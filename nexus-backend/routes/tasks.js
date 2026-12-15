const express = require("express");
const router = express.Router();
const Task = require("../models/Task");
const Project = require("../models/Project");
const ProjectMember = require("../models/ProjectMember");
const ActivityLog = require("../models/ActivityLog");
const Comment = require("../models/Comment");
const auth = require("../middleware/auth");
const { requireProject, requireTask, getProjectRole, pick, isId } = require("../middleware/access");

const STATUSES = ["Pending", "In Progress", "Completed"];
const PRIORITIES = ["Low", "Medium", "High"];
const TASK_FIELDS = [
  "title", "status", "priority", "dueDate", "description",
  "assigneeId", "labels", "subtasks", "blockedBy",
];

const str = (v, max) => typeof v === "string" && v.length <= max;

/**
 * Whitelists and validates user-editable task fields (blocks mass assignment of
 * projectId, createdBy, timeEntries, ...). Returns { data } or { error }.
 */
function sanitizeTaskFields(body) {
  const data = pick(body, TASK_FIELDS);

  if ("title" in data && (!str(data.title, 200) || !data.title.trim())) return { error: "Invalid title" };
  if ("description" in data && !str(data.description, 5000)) return { error: "Invalid description" };
  if ("status" in data && !STATUSES.includes(data.status)) return { error: "Invalid status" };
  if ("priority" in data && !PRIORITIES.includes(data.priority)) return { error: "Invalid priority" };

  if ("dueDate" in data) {
    if (!data.dueDate) data.dueDate = null;
    else if (typeof data.dueDate !== "string" || Number.isNaN(Date.parse(data.dueDate))) {
      return { error: "Invalid due date" };
    }
  }

  if ("assigneeId" in data) {
    if (!data.assigneeId) data.assigneeId = null;
    else if (!isId(data.assigneeId)) return { error: "Invalid assignee" };
  }

  if ("labels" in data) {
    if (!Array.isArray(data.labels) || data.labels.length > 20) return { error: "Invalid labels" };
    data.labels = data.labels
      .filter((l) => l && str(l.name, 40) && l.name.trim())
      .map((l) => ({ name: l.name.trim(), color: str(l.color, 20) ? l.color : "" }));
  }

  if ("subtasks" in data) {
    if (!Array.isArray(data.subtasks) || data.subtasks.length > 100) return { error: "Invalid subtasks" };
    data.subtasks = data.subtasks
      .filter((s) => s && str(s.text, 300) && s.text.trim())
      .map((s) => ({ text: s.text.trim(), done: !!s.done }));
  }

  if ("blockedBy" in data) {
    if (!Array.isArray(data.blockedBy) || data.blockedBy.length > 100 || !data.blockedBy.every(isId)) {
      return { error: "Invalid dependencies" };
    }
  }

  return { data };
}

/** Assignee must be on the project; blockers must be other tasks in the same project. */
async function validateReferences(projectId, data, selfId) {
  if (data.assigneeId) {
    const role = await getProjectRole(projectId, data.assigneeId);
    if (!role) return "Assignee must be a member of this project";
  }
  if (data.blockedBy) {
    const unique = [...new Set(data.blockedBy)].filter((id) => id !== String(selfId));
    const count = await Task.countDocuments({ _id: { $in: unique }, projectId });
    if (count !== unique.length) return "Dependencies must be tasks in the same project";
    data.blockedBy = unique;
  }
  return null;
}

// GET all tasks across all user's projects (dashboard + calendar)
router.get("/all", auth, async (req, res) => {
  try {
    const memberProjectIds = await ProjectMember.find({ userId: req.userId }).distinct("projectId");
    const ownedProjectIds = await Project.find({ userId: req.userId }).distinct("_id");
    const allIds = [...new Set([...memberProjectIds.map(String), ...ownedProjectIds.map(String)])];
    const tasks = await Task.find({ projectId: { $in: allIds } })
      .populate("assigneeId", "name")
      .populate("createdBy", "name")
      .populate("blockedBy", "title status");
    res.json(tasks);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch tasks" });
  }
});

// GET tasks by project (members only)
router.get("/:projectId", auth, requireProject("projectId"), async (req, res) => {
  try {
    const tasks = await Task.find({ projectId: req.params.projectId })
      .populate("assigneeId", "name")
      .populate("createdBy", "name")
      .populate("blockedBy", "title status");
    res.json(tasks);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch tasks" });
  }
});

// ADD task (members only)
router.post("/", auth, async (req, res) => {
  try {
    const { projectId } = req.body;
    if (!isId(projectId)) return res.status(400).json({ error: "A valid projectId is required" });
    if (!(await getProjectRole(projectId, req.userId))) {
      return res.status(404).json({ error: "Project not found" });
    }

    const { data, error } = sanitizeTaskFields(req.body);
    if (error) return res.status(400).json({ error });
    if (!data.title) return res.status(400).json({ error: "Title is required" });

    const refError = await validateReferences(projectId, data);
    if (refError) return res.status(400).json({ error: refError });

    const task = new Task({ ...data, projectId, createdBy: req.userId });
    await task.save();
    const populated = await task.populate([
      { path: "assigneeId", select: "name" },
      { path: "createdBy", select: "name" },
    ]);

    await ActivityLog.create({
      taskId: task._id,
      projectId: task.projectId,
      userId: req.userId,
      action: "task_created",
      meta: {},
    });

    const io = req.app.get("io");
    io.to(`project:${task.projectId}`).emit("task:created", populated);
    res.json(populated);
  } catch (err) {
    res.status(500).json({ error: "Failed to create task" });
  }
});

// UPDATE task (members only)
router.put("/:id", auth, requireTask("id"), async (req, res) => {
  try {
    const { data, error } = sanitizeTaskFields(req.body);
    if (error) return res.status(400).json({ error });
    const refError = await validateReferences(req.task.projectId, data, req.task._id);
    if (refError) return res.status(400).json({ error: refError });

    const before = await req.task.populate("assigneeId", "name");
    const beforeStatus = before.status;
    const beforePriority = before.priority;
    const beforeAssignee = before.assigneeId?._id?.toString() || null;
    const beforeAssigneeName = before.assigneeId?.name || "";

    const updated = await Task.findByIdAndUpdate(req.params.id, data, { new: true })
      .populate("assigneeId", "name")
      .populate("createdBy", "name")
      .populate("blockedBy", "title status");

    // Detect field changes and log them
    if (beforeStatus !== updated.status) {
      await ActivityLog.create({
        taskId: updated._id, projectId: updated.projectId, userId: req.userId,
        action: "status_changed", meta: { from: beforeStatus, to: updated.status },
      });
    }
    if (beforePriority !== updated.priority) {
      await ActivityLog.create({
        taskId: updated._id, projectId: updated.projectId, userId: req.userId,
        action: "priority_changed", meta: { from: beforePriority, to: updated.priority },
      });
    }

    const afterAssignee = updated.assigneeId?._id?.toString() || null;
    if (beforeAssignee !== afterAssignee) {
      if (!afterAssignee) {
        await ActivityLog.create({
          taskId: updated._id, projectId: updated.projectId, userId: req.userId,
          action: "unassigned", meta: { previousAssigneeName: beforeAssigneeName },
        });
      } else {
        await ActivityLog.create({
          taskId: updated._id, projectId: updated.projectId, userId: req.userId,
          action: "assigned", meta: { assigneeName: updated.assigneeId?.name || "" },
        });
      }
    }

    const io = req.app.get("io");
    io.to(`project:${updated.projectId}`).emit("task:updated", updated);
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: "Failed to update task" });
  }
});

// DELETE task (members only)
router.delete("/:id", auth, requireTask("id"), async (req, res) => {
  try {
    const task = req.task;
    await ActivityLog.deleteMany({ taskId: task._id });
    await Comment.deleteMany({ taskId: task._id });
    await Task.findByIdAndDelete(task._id);
    // Drop dangling dependency references to the deleted task
    await Task.updateMany({ blockedBy: task._id }, { $pull: { blockedBy: task._id } });
    const io = req.app.get("io");
    io.to(`project:${task.projectId}`).emit("task:deleted", { _id: req.params.id });
    res.json({ message: "Task deleted" });
  } catch (err) {
    res.status(500).json({ error: "Failed to delete task" });
  }
});

// PATCH subtasks (members only)
router.patch("/:id/subtasks", auth, requireTask("id"), async (req, res) => {
  try {
    const { data, error } = sanitizeTaskFields({ subtasks: req.body.subtasks });
    if (error || !data.subtasks) return res.status(400).json({ error: error || "subtasks is required" });

    const updated = await Task.findByIdAndUpdate(
      req.params.id,
      { subtasks: data.subtasks },
      { new: true }
    ).populate("assigneeId", "name").populate("blockedBy", "title status");
    const io = req.app.get("io");
    io.to(`project:${updated.projectId}`).emit("task:updated", updated);
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: "Failed to update subtasks" });
  }
});

// POST time entry (members only)
router.post("/:id/time", auth, requireTask("id"), async (req, res) => {
  try {
    const { hours, note } = req.body;
    const parsed = parseFloat(hours);
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 1000) {
      return res.status(400).json({ error: "Hours must be a positive number" });
    }
    if (note !== undefined && !str(note, 300)) return res.status(400).json({ error: "Invalid note" });

    const entry = { userId: req.userId, hours: parsed, note: note || "", date: new Date() };
    const updated = await Task.findByIdAndUpdate(
      req.params.id,
      { $push: { timeEntries: entry } },
      { new: true }
    ).populate("timeEntries.userId", "name");
    res.json(updated.timeEntries);
  } catch (err) {
    res.status(500).json({ error: "Failed to log time" });
  }
});

// GET time entries (members only)
router.get("/:id/time", auth, requireTask("id"), async (req, res) => {
  try {
    const task = await Task.findById(req.params.id).populate("timeEntries.userId", "name");
    const total = task.timeEntries.reduce((sum, e) => sum + e.hours, 0);
    res.json({ entries: task.timeEntries, total });
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch time entries" });
  }
});

module.exports = router;
