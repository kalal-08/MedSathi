// google-services.json is not in git. On EAS it comes from the GOOGLE_SERVICES_JSON file variable
// (`eas env:create`); on this computer the local copy is used. Everything else is in app.json.
module.exports = ({ config }) => ({
  ...config,
  android: { ...config.android, googleServicesFile: process.env.GOOGLE_SERVICES_JSON ?? './google-services.json' },
});
