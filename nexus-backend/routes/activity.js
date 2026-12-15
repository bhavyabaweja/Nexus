const express = require("express");
const router = express.Router();
const ActivityLog = require("../models/ActivityLog");
const auth = require("../middleware/auth");
const { requireTask } = require("../middleware/access");

// GET activity log for a task (project members only)
router.get("/task/:taskId", auth, requireTask("taskId"), async (req, res) => {
  try {
    const logs = await ActivityLog.find({ taskId: req.params.taskId })
      .populate("userId", "name")
      .sort({ createdAt: 1 });
    res.json(logs);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch activity log" });
  }
});

module.exports = router;
