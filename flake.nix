{
  description = "fluxer-cli: read and send Fluxer messages as the user signed in to the Fluxer desktop app";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs =
    { self, nixpkgs }:
    let
      inherit (nixpkgs) lib;
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
      ];
      forAllSystems = f: lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in
    {
      packages = forAllSystems (
        pkgs:
        let
          bun-aot = pkgs.callPackage ./nix/bun-aot.nix { };
          fluxer-cli = pkgs.callPackage ./nix/fluxer-cli.nix { inherit bun-aot; };
        in
        {
          inherit bun-aot fluxer-cli;
          default = fluxer-cli;
        }
      );

      checks = forAllSystems (pkgs: {
        fluxer-cli = self.packages.${pkgs.stdenv.hostPlatform.system}.fluxer-cli;
      });

      devShells = forAllSystems (pkgs: {
        default = pkgs.mkShell {
          packages = [
            self.packages.${pkgs.stdenv.hostPlatform.system}.bun-aot
            pkgs.sqlite
            # StrykerJS (mutation testing, a devDependency) runs on Node.
            pkgs.nodejs
          ];
        };
      });
    };
}
