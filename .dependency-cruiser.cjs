/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      from: {},
      to: { circular: true },
    },
    {
      name: "domain-is-pure",
      severity: "error",
      from: { path: "^src/domain" },
      to: {
        path: "^src/(adapters|services|features|app)",
      },
    },
    {
      name: "domain-no-framework-or-sdk-rpc",
      severity: "error",
      from: { path: "^src/domain" },
      to: {
        path: "node_modules/(react|next|@stellar/stellar-sdk)",
      },
    },
    {
      name: "adapters-no-upward-deps",
      severity: "error",
      from: { path: "^src/adapters" },
      to: {
        path: "^src/(services|features|app)",
      },
    },
    {
      name: "services-no-ui-deps",
      severity: "error",
      from: { path: "^src/services" },
      to: {
        path: "^src/(features|app)",
      },
    },
    {
      name: "features-use-services-not-adapters",
      severity: "error",
      from: { path: "^src/features" },
      to: {
        path: "^src/(adapters|app)",
      },
    },
    {
      name: "app-no-direct-adapters",
      severity: "error",
      from: { path: "^src/app" },
      to: {
        path: "^src/adapters",
      },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.json" },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["types", "import", "node", "default"],
    },
  },
};
