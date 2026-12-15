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

const certPem = process.env.CERT_PEM;
const keyPem = process.env.KEY_PEM;

(async () => {
  if (!certPem || !keyPem) {
    console.error("CERT_PEM and KEY_PEM env vars required");
    process.exit(1);
  }
  
  console.log("Registering certificate via JMAP...\n");
  
  const res = await jmap([
    ["x:Certificate/set", {
      accountId: "d333333",
      create: {
        "agentmail": {
          "@type": "Certificate",
          "certPem": certPem,
          "keyPem": keyPem
        }
      }
    }, "c1"]
  ]);
  
  const parsed = JSON.parse(res.body);
  console.log("Response:", JSON.stringify(parsed.methodResponses[0][1], null, 2));
})();