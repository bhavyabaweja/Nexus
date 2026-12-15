const express = require("express");
const router = express.Router();
const Project = require("../models/Project");
const Task = require("../models/Task");
const Comment = require("../models/Comment");
const ProjectMember = require("../models/ProjectMember");
const User = require("../models/User");
const ActivityLog = require("../models/ActivityLog");
const auth = require("../middleware/auth");
const { requireProject, pick, isId } = require("../middleware/access");

const STATUSES = ["Pending", "In Progress", "Completed"];
const EDITABLE_FIELDS = ["name", "description", "status"];

/** Validates user-editable project fields. Returns an error string, or null if valid. */
function validateProjectFields(data, { requireName }) {
  if (requireName && (typeof data.name !== "string" || !data.name.trim())) {
    return "Project name is required";
  }
  if (data.name !== undefined && (typeof data.name !== "string" || !data.name.trim() || data.name.length > 120)) {
    return "Invalid project name";
  }
  if (data.description !== undefined && (typeof data.description !== "string" || data.description.length > 2000)) {
    return "Invalid description";
  }
  if (data.status !== undefined && !STATUSES.includes(data.status)) {
    return "Invalid status";
  }
  return null;
}

// GET all projects (owned or member)
router.get("/", auth, async (req, res) => {
  try {
    const memberProjectIds = await ProjectMember.find({ userId: req.userId }).distinct("projectId");
    const projects = await Project.find({
      $or: [{ userId: req.userId }, { _id: { $in: memberProjectIds } }]
    });
    res.json(projects);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch projects" });
  }
});

// ADD project — the caller becomes its Owner
router.post("/", auth, async (req, res) => {
  try {
    const data = pick(req.body, [...EDITABLE_FIELDS, "owner"]);
    const problem = validateProjectFields(data, { requireName: true });
    if (problem) return res.status(400).json({ error: problem });
    if (data.owner !== undefined && typeof data.owner !== "string") delete data.owner;

    const newProject = new Project({ ...data, userId: req.userId });
    await newProject.save();
    await ProjectMember.create({ projectId: newProject._id, userId: req.userId, role: "Owner" });
    res.json(newProject);
  } catch (err) {
    res.status(500).json({ error: "Failed to create project" });
  }
});

// UPDATE project (Owner only; ownership fields can never be changed)
router.put("/:id", auth, requireProject("id", { ownerOnly: true }), async (req, res) => {
  try {
    const data = pick(req.body, EDITABLE_FIELDS);
    const problem = validateProjectFields(data, { requireName: false });
    if (problem) return res.status(400).json({ error: problem });

    const updated = await Project.findByIdAndUpdate(req.params.id, data, { new: true });
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: "Failed to update project" });
  }
});

// DELETE project (Owner only) — also deletes tasks, comments, members, activity logs
router.delete("/:id", auth, requireProject("id", { ownerOnly: true }), async (req, res) => {
  try {
    const taskIds = await Task.find({ projectId: req.params.id }).distinct("_id");
    await Comment.deleteMany({ taskId: { $in: taskIds } });
    await Task.deleteMany({ projectId: req.params.id });
    await ProjectMember.deleteMany({ projectId: req.params.id });
    await ActivityLog.deleteMany({ projectId: req.params.id });
    await Project.findByIdAndDelete(req.params.id);
    res.json({ message: "Project deleted" });
  } catch (err) {
    res.status(500).json({ error: "Failed to delete project" });
  }
});

// GET members of a project (any member)
router.get("/:id/members", auth, requireProject("id"), async (req, res) => {
  try {
    const members = await ProjectMember.find({ projectId: req.params.id })
      .populate("userId", "name email");
    res.json(members);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch members" });
  }
});

// INVITE member by email (Owner only)
router.post("/:id/invite", auth, requireProject("id", { ownerOnly: true }), async (req, res) => {
  try {
    const { email } = req.body;
    if (typeof email !== "string" || !email.trim()) {
      return res.status(400).json({ error: "A valid email is required" });
    }
    const user = await User.findOne({ email: email.trim() });
    if (!user) return res.status(404).json({ error: "No user found with that email" });

    const existing = await ProjectMember.findOne({ projectId: req.params.id, userId: user._id });
    if (existing) return res.status(409).json({ error: "User is already a member" });

    const member = await ProjectMember.create({
      projectId: req.params.id,
      userId: user._id,
      role: "Member",
    });
    const populated = await member.populate("userId", "name email");

    res.json(populated);
  } catch (err) {
    res.status(500).json({ error: "Failed to invite member" });
  }
});

// REMOVE member — Owner can remove anyone but themself; a Member can remove only themself (leave)
router.delete("/:id/members/:userId", auth, requireProject("id"), async (req, res) => {
  try {
    const { userId } = req.params;
    if (!isId(userId)) return res.status(400).json({ error: "Invalid user id" });

    const isSelf = String(userId) === String(req.userId);
    if (req.projectRole !== "Owner" && !isSelf) {
      return res.status(403).json({ error: "Only the project owner can remove other members" });
    }

    const project = await Project.findById(req.params.id).select("userId");
    if (String(project.userId) === String(userId)) {
      return res.status(400).json({ error: "The project owner cannot be removed" });
    }

    await ProjectMember.deleteOne({ projectId: req.params.id, userId });
    res.json({ message: "Member removed" });
  } catch (err) {
    res.status(500).json({ error: "Failed to remove member" });
  }
});

module.exports = router;
