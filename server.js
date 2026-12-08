const http = require('http');
const next = require('next');

const app = next({
  dev: false,
  dir: __dirname,
});

const handle = app.getRequestHandler();
const port = Number.parseInt(process.env.PORT || '3000', 10);

app.prepare()
  .then(() => {
    const server = http.createServer((request, response) => {
      handle(request, response);
    });

    server.listen(port, () => {
      console.log(`Next.js frontend is listening on port ${port}`);
    });
  })
  .catch((error) => {
    console.error('Failed to start the Next.js frontend:', error);
    process.exit(1);
  });
