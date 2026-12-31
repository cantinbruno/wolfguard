'use strict';

// Parts of the application that only some screens need are loaded the first time they are used, from the same
// site (same content security rules), with the build revision so that a new version is never served from cache.
const appScriptRevision = new URL(document.currentScript?.src || location.href).searchParams.get('wg') || '';
const appScriptLoads = new Map();
// Filled by the build with the SHA-384 of every file loaded on demand: the browser refuses a file that differs.
const appScriptIntegrity = {};
function loadAppScript(path) {
  if (!appScriptLoads.has(path))
    appScriptLoads.set(path, new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = path + (appScriptRevision ? '?wg=' + encodeURIComponent(appScriptRevision) : '');
      if (appScriptIntegrity[path]) { script.integrity = appScriptIntegrity[path]; script.crossOrigin = 'anonymous'; }
      script.onload = resolve;
      script.onerror = () => { appScriptLoads.delete(path); reject(new Error('Une partie de l’application n’a pas pu être chargée. Vérifie la connexion puis réessaie.')); };
      document.head.append(script);
    }));
  return appScriptLoads.get(path);
}
// "Site web" (the largest screen) arrives with its first opening; leaving it before that has nothing to reset.
if (typeof window.websiteWorkspace === 'undefined')
  window.websiteWorkspace = {
    reset() {},
    async render(...args) {
      await loadAppScript('js/views/site/website.js');
      return window.websiteWorkspace.render(...args);
    }
  };
