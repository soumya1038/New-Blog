const mongoose = require('mongoose');
const { provision, models, privileges, requireStorage } = require('../services/moderationStorage');
if (require.main === module) {
  if (process.argv.includes('--roles')) {
    const db = process.argv.at(-1);
    if (!/^[\w-]+$/.test(db) || db === '--roles') throw new Error('Specify the development database name.');
    console.log(
      JSON.stringify(
        ['setup', 'runtime', 'registrar'].map((role) => ({ role, privileges: privileges(db, role) })),
        null,
        2
      )
    );
    process.exit(0);
  }
  const check = process.argv.includes('--check');
  const uri = check ? process.env.MONGODB_URI : process.env.MODERATION_SETUP_URI;
  if (!uri || (!check && uri === process.env.MONGODB_URI) || process.env.NODE_ENV !== 'development')
    throw new Error('Use a dedicated development setup connection.');
  mongoose
    .connect(uri, { autoCreate: false, autoIndex: false })
    .then(async () => {
      if (!check) {
        await require('../services/moderationStorage').verifyRole(mongoose.connection, 'setup');
        return provision();
      }
      await requireStorage();
      await require('../services/moderationEvidence').registrar();
    })
    .then(() => console.log(check ? 'Moderation storage verified.' : 'Moderation indexes provisioned.'))
    .catch((err) => {
      console.error('Setup failed', err.name, err.code);
      process.exitCode = 1;
    })
    .finally(async () => {
      await require('../services/moderationEvidence').closeRegistrar();
      await mongoose.disconnect();
    });
}
module.exports = { provision, models };
