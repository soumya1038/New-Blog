const mongoose = require('mongoose');
const {
  GROUP_PERMISSION_KEYS,
  GROUP_PERMISSION_TEMPLATES,
} = require('../../utils/groupPermissionTemplates');

const permissionDefinition = Object.fromEntries(
  GROUP_PERMISSION_KEYS.map(key => [
    key,
    {
      type: Boolean,
      default: Boolean(GROUP_PERMISSION_TEMPLATES.member[key]),
    },
  ])
);

const chatPermissionSchema = new mongoose.Schema(permissionDefinition, {
  _id: false,
  minimize: false,
});

module.exports = {
  chatPermissionSchema,
  permissionDefinition,
};
