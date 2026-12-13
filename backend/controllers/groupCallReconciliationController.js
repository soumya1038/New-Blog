const {
  getGroupCallReconciliationStatus,
} = require('../services/groupCallReconciliationService');
const { logError } = require('../utils/safeErrorLog');

exports.getStatus = async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store, private');
    return res.json({
      success: true,
      ...(await getGroupCallReconciliationStatus()),
    });
  } catch (error) {
    logError('Group call reconciliation status error:', error);
    return res.status(500).json({
      success: false,
      message: 'Group call reconciliation status is unavailable',
    });
  }
};
