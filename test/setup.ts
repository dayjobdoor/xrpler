// Tests assert English UI text whatever the machine's locale is.
process.env.XRPLER_LANG = "en";
// And start from xrpler's defaults, whatever the developer has exported.
for (const name of ["XRPL_SEED", "XRPL_NETWORK", "XRPL_MAINNET_RPC", "XRPLER_ALLOW_MAINNET", "XRPLER_HOME", "XRPLER_FOOTER", "XRPLER_IPFS_GATEWAY", "PI_OFFLINE"]) delete process.env[name];
