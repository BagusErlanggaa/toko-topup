const { catalog, send } = require('../lib/core');
module.exports = async (req, res) => {
  try { send(res, 200, await catalog()); } catch (e) { send(res, 500, { error: e.message }); }
};
