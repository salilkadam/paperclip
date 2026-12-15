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
  console.log("Step 1: Creating domain agentmail.baisoln.com...");
  let res = await jmap([
    ["x:Domain/set", {
      accountId: "d333333",
      create: {
        "baisoln": {"@type": "Domain", "name": "agentmail.baisoln.com"}
      }
    }, "c1"]
  ]);
  const domResp = JSON.parse(res.body).methodResponses[0][1];
  console.log(domResp.created?.baisoln ? "✓ Domain created" : (domResp.notCreated?.baisoln?.type === "primaryKeyViolation" ? "✓ Domain already exists" : "✗ Failed"));
  
  // Get domain IDs
  res = await jmap([["x:Domain/get", {accountId: "d333333"}, "c-domains"]]);
  const domains = JSON.parse(res.body).methodResponses[0][1];
  const relioraId = domains.list.find(d => d.name === "agentmail.reliora.ai")?.id;
  const baisolnId = domains.list.find(d => d.name === "agentmail.baisoln.com")?.id;
  console.log("Domain IDs:", {reliora: relioraId, baisoln: baisolnId});
  
  console.log("\nStep 2: Creating 4 accounts...");
  const accounts = [
    {key: "info-reliora", name: "info", domainId: relioraId},
    {key: "support-reliora", name: "support", domainId: relioraId},
    {key: "info-baisoln", name: "info", domainId: baisolnId},
    {key: "support-baisoln", name: "support", domainId: baisolnId}
  ];
  
  const accountIds = {};
  for (const acc of accounts) {
    res = await jmap([
      ["x:Account/set", {
        accountId: "d333333",
        create: {
          [acc.key]: {
            "@type": "User",
            "name": acc.name,
            "domainId": acc.domainId
          }
        }
      }, `c-${acc.key}`]
    ]);
    const resp = JSON.parse(res.body).methodResponses[0][1];
    if (resp.created) {
      console.log(`✓ Created ${acc.name}@${acc.domainId === relioraId ? "reliora.ai" : "baisoln.com"} (id: ${resp.created[acc.key].id})`);
      accountIds[acc.key] = resp.created[acc.key].id;
    } else if (resp.notCreated) {
      const err = resp.notCreated[acc.key];
      console.log(`✗ Failed ${acc.key}: ${err.type} - ${err.description || ""}`);
    }
  }
  
  console.log("\nStep 3: Setting passwords...");
  const passwords = {
    "info-reliora": "AmrRfDKCZZ4tw4jejW0KiuAN",
    "support-reliora": "82YroeJVyn2K3tcTokBJ5Cvu",
    "info-baisoln": "8AeYGFu4BiPMM908uCw69VUt",
    "support-baisoln": "UYSSO7osk298cKIyJKz28eER"
  };
  
  for (const [key, password] of Object.entries(passwords)) {
    const accountId = accountIds[key];
    if (!accountId) {
      console.log(`✗ No account ID for ${key}`);
      continue;
    }
    
    res = await jmap([
      ["x:Account/set", {
        accountId: "d333333",
        update: {
          [accountId]: {
            "credentials": {
              "0": {
                "@type": "Password",
                "secret": password
              }
            }
          }
        }
      }, `pw-${key}`]
    ]);
    const resp = JSON.parse(res.body).methodResponses[0][1];
    if (resp.updated) {
      console.log(`✓ Set password for ${key}`);
    } else if (resp.notUpdated) {
      console.log(`✗ Failed ${key}: ${JSON.stringify(resp.notUpdated[accountId])}`);
    }
  }
  
  console.log("\n✓ Provisioning complete!");
  console.log("\nAccount mapping:");
  console.log("info@agentmail.reliora.ai → account id:", accountIds["info-reliora"]);
  console.log("support@agentmail.reliora.ai → account id:", accountIds["support-reliora"]);
  console.log("info@agentmail.baisoln.com → account id:", accountIds["info-baisoln"]);
  console.log("support@agentmail.baisoln.com → account id:", accountIds["support-baisoln"]);
})();