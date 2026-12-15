const http = require("http");
const auth = "Basic " + Buffer.from("admin:AgentMailRecovery2024!").toString("base64");

function jmap(methods) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify({
      using: ["urn:ietf:params:jmap:core", "urn:stalwart:jmap"],
      methodCalls: methods
    });
    const req = http.request({
      host: "stalwart.mail.svc.cluster.local",
      port: 8080,
      path: "/jmap/",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": auth,
        "Content-Length": Buffer.byteLength(payload)
      }
    }, res => {
      let b = "";
      res.on("data", d => b += d);
      res.on("end", () => resolve({ code: res.statusCode, body: b }));
    });
    req.on("error", reject);
    req.write(payload);
    req.end();
  });
}

(async () => {
  // Probe 1: try create with different shapes
  const probes = [
    // Try with principal as required field
    ["x:Account/set", {
      accountId: "d333333",
      create: {
        "info": {
          "@type": "Account",
          "name": "info",
          "principal": "info@agentmail.reliora.ai"
        }
      }
    }, "p1"],
    // Try with domains array
    ["x:Account/set", {
      accountId: "d333333",
      create: {
        "info2": {
          "@type": "Account",
          "name": "info2",
          "principal": "info2@agentmail.reliora.ai",
          "domains": ["agentmail.reliora.ai"]
        }
      }
    }, "p2"],
    // Try with just name (minimal)
    ["x:Account/set", {
      accountId: "d333333",
      create: {
        "info3": {
          "@type": "Account",
          "name": "info3"
        }
      }
    }, "p3"]
  ];

  for (const [method, args, id] of probes) {
    const res = await jmap([[method, args, id]]);
    console.log(`Probe ${id}: ${res.code}`);
    console.log(res.body.slice(0, 500));
    console.log("---");
  }
})();