// Web worker bootstrap for the MaroText editor (Monaco). Kept as a file of its own so the page's content-security policy can stay strict.
self.MonacoEnvironment = { baseUrl: new URL('../node_modules/monaco-editor/min/', self.location.href).href };
importScripts(self.MonacoEnvironment.baseUrl + 'vs/base/worker/workerMain.js');
