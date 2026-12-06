// What you do on a page goes to the factory through ffSend, one send at a time and in order, until each gets through:
// one that failed for want of the network (no answer, no answer in time, the server unreachable) is tried again, a bar
// at the bottom of the page saying so, and the page asks before you leave it while one hasn't gone. Each send carries
// a key (X-Send-Key) that the server finds in commands.jsonl if it already appended it, so one whose answer was lost
// isn't appended twice. A refusal (an error the server explains) is the caller's to show.
(function () {
  if (window.ffSend) return;
  var TIMEOUT_MS = 20000;
  var MAX_DELAY_MS = 15000;
  var queue = []; // { key, type, body, resolve, reject }
  var busy = false;
  var tries = 0; // of the send at the head of the queue, that failed
  var timer = null;
  var nextAt = 0;
  var bar = null;
  var ticking = null;

  function newKey() {
    var bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    return Array.prototype.map
      .call(bytes, function (b) {
        return (b < 16 ? "0" : "") + b.toString(16);
      })
      .join("");
  }

  // body: a command or an array of them, or a form's fields (URLSearchParams). Resolves with the server's answer.
  function ffSend(body) {
    return new Promise(function (resolve, reject) {
      var form = body instanceof URLSearchParams;
      queue.push({
        key: newKey(),
        type: form ? "application/x-www-form-urlencoded" : "application/json",
        body: form ? body.toString() : JSON.stringify(body),
        resolve: resolve,
        reject: reject,
      });
      pump();
    });
  }
  ffSend.pending = function () {
    return queue.length;
  };
  window.ffSend = ffSend;

  function pump() {
    if (busy || timer || !queue.length) return;
    busy = true;
    render();
    var item = queue[0];
    var abort = new AbortController();
    var timeout = setTimeout(function () {
      abort.abort();
    }, TIMEOUT_MS);
    fetch("/api/commands", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": item.type, "X-Send-Key": item.key },
      body: item.body,
      signal: abort.signal,
    })
      .then(function (r) {
        return r.json().then(
          function (b) {
            return { r: r, b: b };
          },
          function () {
            return { r: r, b: null };
          },
        );
      })
      .then(
        function (x) {
          clearTimeout(timeout);
          if (x.r.ok && x.b) finish(item, null, x.b);
          // A gateway's error is the network's; one the server explains is final.
          else if (x.b && x.b.error && [502, 503, 504].indexOf(x.r.status) === -1) finish(item, new Error(x.b.error));
          else again();
        },
        function () {
          clearTimeout(timeout);
          again();
        },
      );
  }

  function finish(item, error, answer) {
    queue.shift();
    busy = false;
    tries = 0;
    if (error) item.reject(error);
    else item.resolve(answer);
    render();
    pump();
  }

  function again() {
    busy = false;
    tries++;
    var delay = Math.min(1000 * Math.pow(2, tries - 1), MAX_DELAY_MS);
    nextAt = Date.now() + delay;
    timer = setTimeout(function () {
      timer = null;
      pump();
    }, delay);
    render();
  }

  function tryNow() {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    pump();
  }
  window.addEventListener("online", tryNow);
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") tryNow();
  });
  window.addEventListener("beforeunload", function (event) {
    if (!queue.length) return;
    event.preventDefault();
    event.returnValue = "";
  });

  // The bar shows once a send failed, until the queue is empty.
  function render() {
    var show = queue.length > 0 && tries > 0;
    if (!show) {
      if (bar) bar.style.display = "none";
      clearInterval(ticking);
      ticking = null;
      return;
    }
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "ff-send-bar";
      bar.setAttribute("role", "status");
      bar.style.cssText =
        "position:fixed;left:12px;bottom:12px;z-index:2147483647;gap:10px;align-items:center;padding:6px 10px;border-radius:6px;background:#7a4a00;color:#fff;font:13px system-ui,sans-serif;box-shadow:0 2px 6px rgba(0,0,0,.3)";
      bar.appendChild(document.createElement("span"));
      var button = document.createElement("button");
      button.type = "button";
      button.textContent = "Try now";
      button.style.cssText = "font:inherit;padding:2px 8px;cursor:pointer";
      button.addEventListener("click", tryNow);
      bar.appendChild(button);
      document.body.appendChild(bar);
    }
    bar.style.display = "flex";
    var what = queue.length === 1 ? "1 action" : queue.length + " actions";
    bar.firstChild.textContent = busy
      ? "Sending " + what + " to the factory…"
      : "Waiting for the network to send " + what + " to the factory: next try in " + Math.max(1, Math.ceil((nextAt - Date.now()) / 1000)) + " s";
    bar.lastChild.hidden = busy;
    if (!ticking) ticking = setInterval(render, 1000);
  }
})();
