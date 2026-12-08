# Bun with the ahead-of-time compiler (`bun compile`).
#
# NOTE: As of 2026-12-07 `bun compile` exists only in canary builds. Stable
# Bun 1.4.5 has no AOT compiler. Bun publishes every canary to npm under an
# immutable version, so this file pins one by its npm integrity hash.
# Replace it with nixpkgs' `bun` once a stable release ships `bun compile`.
#
# The derivation reuses nixpkgs' Bun package (autoPatchelf on Linux, the ICU
# and code-signing fixups on macOS, shell completions) and swaps the source.
{ bun, fetchurl, stdenvNoCC }:

let
  version = "1.4.5-canary.20261207.1";

  npmPackage = {
    x86_64-linux = {
      name = "bun-linux-x64";
      hash = "sha512-j6noSISDSDGH21YeEwwxjMqWeYPK1PBYGqRXckU+UDqgRe26/d2xM2pIjBfHhnfW2Tu7Cf6ToZbDVMGkGQ36/A==";
    };
    aarch64-linux = {
      name = "bun-linux-aarch64";
      hash = "sha512-SFPkZ39OHmlHfT3Ny2d6xmXlR6qTucl/ipkoklZPl3+Alz/5Ctr+9TZbFhiGcM+c9iZms+SSXRiv5M2Kxu5zvQ==";
    };
    aarch64-darwin = {
      name = "bun-darwin-aarch64";
      hash = "sha512-leBEJaSYWWS3ss4XWYtqW+tPWhzBye+ZKuvpxt4lmMTB8IyxpvqPoYBUUjLFqJoZf9I7jhjEpXRyioVLHldXyQ==";
    };
  };

  system = stdenvNoCC.hostPlatform.system;
  pkg = npmPackage.${system} or (throw "bun-aot: no Bun canary pinned for ${system}");
in
bun.overrideAttrs (old: {
  pname = "bun-aot";
  inherit version;
  src = fetchurl {
    url = "https://registry.npmjs.org/@oven/${pkg.name}/-/${pkg.name}-${version}.tgz";
    inherit (pkg) hash;
  };
  # The npm tarball unpacks to package/bin/bun. nixpkgs' installPhase
  # installs ./bun from the source root.
  sourceRoot = "package/bin";
  # IMPORTANT: strip corrupts Bun executables. nixpkgs' Bun relies on the
  # same flag.
  dontStrip = true;
  meta = old.meta // {
    description = "Bun canary with the ahead-of-time compiler";
    platforms = builtins.attrNames npmPackage;
  };
})
