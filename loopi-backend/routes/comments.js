const express = require("express");
const router = express.Router();
const Comment = require("../models/Comment");
const ActivityLog = require("../models/ActivityLog");
const auth = require("../middleware/auth");
const { requireTask, getTaskAccess } = require("../middleware/access");

// GET comments for a task (project members only)
router.get("/:taskId", auth, requireTask("taskId"), async (req, res) => {
  try {
    const comments = await Comment.find({ taskId: req.params.taskId })
      .populate("userId", "name")
      .sort({ createdAt: 1 });
    res.json(comments);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch comments" });
  }
});

// ADD comment (project members only)
router.post("/", auth, async (req, res) => {
  try {
    const { taskId } = req.body;
    const text = typeof req.body.text === "string" ? req.body.text.trim() : "";
    if (!text || text.length > 2000) {
      return res.status(400).json({ error: "Comment must be 1–2000 characters" });
    }

    const { task, role } = await getTaskAccess(taskId, req.userId);
    if (!task || !role) return res.status(404).json({ error: "Task not found" });

    const comment = await Comment.create({ taskId: task._id, userId: req.userId, text });
    const populated = await comment.populate("userId", "name");

    // Room is derived from the task itself, never from client-supplied data
    const io = req.app.get("io");
    io.to(`project:${task.projectId}`).emit("comment:added", { taskId: String(task._id), comment: populated });

    await ActivityLog.create({
      taskId: task._id,
      projectId: task.projectId,
      userId: req.userId,
      action: "commented",
      meta: { preview: text.slice(0, 80) },
    });

    res.json(populated);
  } catch (err) {
    res.status(500).json({ error: "Failed to add comment" });
  }
});

module.exports = router;
