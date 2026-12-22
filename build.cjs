const fs = require("node:fs"),
  read = (f) => fs.readFileSync(f, "utf8");
const input =
  `const css=${JSON.stringify(read("style.css"))};\n` +
  ["core.js", "paths.js", "ovn.jsx", "ui.jsx"].map(read).join("\n");
const { code } = require("esbuild").transformSync(input, {
  loader: "jsx",
  target: "es2022",
  format: "iife",
});
fs.mkdirSync("network-fabric", { recursive: true });
fs.writeFileSync("network-fabric/main.js", code);
fs.writeFileSync(
  "network-fabric/package.json",
  JSON.stringify(
    {
      name: "network-fabric",
      version: "0.1.1",
      description: "Read-only Multus, SR-IOV and Kube-OVN inventory",
      main: "main.js",
      devDependencies: { "@kinvolk/headlamp-plugin": "^0.14.0" },
    },
    null,
    2,
  ),
);
