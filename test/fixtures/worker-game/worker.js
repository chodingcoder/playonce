onmessage = (e) => {
  const until = Date.now() + 6;
  while (Date.now() < until) {
    /* think hard */
  }
  postMessage(e.data * 3);
};
