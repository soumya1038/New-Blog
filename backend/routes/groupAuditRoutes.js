const express = require('express');
const mongoose = require('mongoose');
const { protect } = require('../middleware/auth');
const { logError } = require('../utils/safeErrorLog');
const {
  addModeratorNote,
  listAdminActions,
  listGroupReports,
  listModeratorNotes,
  listServiceEvents,
  reviewGroupReport,
  submitGroupReport,
  withdrawGroupReport,
} = require('../services/groupAuditService');

const router = express.Router();

const sendError = (res, error) => {
  const status = Number(error?.statusCode || error?.status);
  if (Number.isInteger(status) && status >= 400 && status < 500) {
    return res.status(status).json({
      message: error.message,
      ...(error.code ? { code: error.code } : {}),
    });
  }
  if (error?.name === 'ValidationError' || error?.name === 'CastError') {
    return res.status(400).json({ message: 'Invalid group safety data' });
  }
  logError('[group-audit] request failed:', error);
  return res.status(500).json({ message: 'Group safety request failed' });
};

const requireObjectId = parameter => (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params[parameter])) {
    return res.status(400).json({ message: `Invalid ${parameter} format` });
  }
  return next();
};
const serializeReport = report => ({
  id: report._id,
  conversation: report.conversation,
  subjectType: report.subjectType,
  subjectUser: report.subjectUser,
  subjectMessage: report.subjectMessage,
  category: report.category,
  evidence: report.evidence,
  status: report.status,
  assignedTo: report.assignedTo,
  decidedAt: report.decidedAt,
  decidedBy: report.decidedBy,
  version: report.version,
  createdAt: report.createdAt,
});
const serializeNote = note => ({
  id: note._id,
  subjectUser: note.subjectUser,
  author: note.author,
  status: note.status,
  createdAt: note.createdAt,
});

router.param('groupId', requireObjectId('groupId'));
router.param('reportId', requireObjectId('reportId'));
router.param('memberId', requireObjectId('memberId'));

router.post('/:groupId/reports', protect, async (req, res) => {
  try {
    const report = await submitGroupReport({
      groupId: req.params.groupId,
      reporterUserId: req.user._id,
      subjectType: req.body?.subjectType,
      subjectId: req.body?.subjectId,
      category: req.body?.category,
      details: req.body?.details,
    });
    return res.status(201).json({ report: serializeReport(report) });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:groupId/reports', protect, async (req, res) => {
  try {
    const reports = await listGroupReports({
      groupId: req.params.groupId,
      reviewerUserId: req.user._id,
      status: req.query?.status,
      limit: req.query?.limit,
    });
    return res.json({ reports });
  } catch (error) {
    return sendError(res, error);
  }
});

router.put('/:groupId/reports/:reportId', protect, async (req, res) => {
  try {
    const report = await reviewGroupReport({
      groupId: req.params.groupId,
      reviewerUserId: req.user._id,
      reportId: req.params.reportId,
      status: req.body?.status,
      reason: req.body?.reason,
      expectedVersion: req.body?.expectedVersion,
    });
    return res.json({ report: serializeReport(report) });
  } catch (error) {
    return sendError(res, error);
  }
});

router.delete('/reports/:reportId', protect, async (req, res) => {
  try {
    const report = await withdrawGroupReport({
      reportId: req.params.reportId,
      reporterUserId: req.user._id,
      expectedVersion: req.body?.expectedVersion ?? req.query?.expectedVersion,
    });
    return res.json({ report: serializeReport(report) });
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/:groupId/members/:memberId/moderator-notes', protect, async (req, res) => {
  try {
    const note = await addModeratorNote({
      groupId: req.params.groupId,
      authorUserId: req.user._id,
      subjectUserId: req.params.memberId,
      body: req.body?.body,
    });
    return res.status(201).json({ note: serializeNote(note) });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:groupId/members/:memberId/moderator-notes', protect, async (req, res) => {
  try {
    const notes = await listModeratorNotes({
      groupId: req.params.groupId,
      reviewerUserId: req.user._id,
      subjectUserId: req.params.memberId,
      limit: req.query?.limit,
    });
    return res.json({ notes });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:groupId/admin-actions', protect, async (req, res) => {
  try {
    const actions = await listAdminActions({
      groupId: req.params.groupId,
      reviewerUserId: req.user._id,
      limit: req.query?.limit,
    });
    return res.json({ actions });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get('/:groupId/service-events', protect, async (req, res) => {
  try {
    const events = await listServiceEvents({
      groupId: req.params.groupId,
      userId: req.user._id,
      limit: req.query?.limit,
    });
    return res.json({ events });
  } catch (error) {
    return sendError(res, error);
  }
});

module.exports = router;
