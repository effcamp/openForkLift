/* Loaded before server.ts in the child (`node --import`) by server-csrf-routes.test.js: starts that
   server and tells the test, over IPC, which routes it registered. The command line's own server.ts
   is then the same module, already running. */
const { routes } = await import('../server.ts');
process.send({ routes: Object.keys(routes) });
