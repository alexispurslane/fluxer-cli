{
  lib,
  stdenv,
  bun-aot,
  patchelf,
}:

let
  inherit (stdenv.hostPlatform) isLinux;
  dynamicLinker = stdenv.cc.bintools.dynamicLinker;
in
stdenv.mkDerivation {
  pname = "fluxer-cli";
  version = "0.1.0";

  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [
      ../package.json
      ../tsconfig.json
      ../src
      ../skill
      ../test
    ];
  };

  nativeBuildInputs = [ bun-aot ] ++ lib.optionals isLinux [ patchelf ];

  dontConfigure = true;

  # IMPORTANT: `bun compile` copies the Bun executable that runs it and
  # rewrites that copy. autoPatchelf gave nixpkgs' Bun a longer interpreter
  # path, which used up the ELF header room, so a compile from it can't trim
  # unused APIs and grows to 163 MB. On Linux the build therefore compiles
  # with the unpatched npm binary. A relative interpreter path (./ld.so) fits
  # in place of the original /lib64/ld-linux-x86-64.so.2, so patchelf moves
  # no headers. The result is 44 MB.
  buildPhase = ''
    runHook preBuild
    export HOME=$TMPDIR
  ''
  + (
    if isLinux then
      ''
        tar -xzf ${bun-aot.src} --strip-components=2 package/bin/bun
        mv bun bun-template
        ln -s ${dynamicLinker} ld.so
        patchelf --no-sort --set-interpreter ./ld.so bun-template
        ./bun-template compile src/main.ts --trim --outfile fluxer-cli
      ''
    else
      ''
        bun compile src/main.ts --trim --outfile fluxer-cli
      ''
  )
  + ''
    runHook postBuild
  '';

  doCheck = true;
  checkPhase = ''
    runHook preCheck
    bun test
    runHook postCheck
  '';

  installPhase = ''
    runHook preInstall
    install -Dm755 fluxer-cli $out/bin/fluxer-cli
    # The agent skill as a skill folder, for configs that link skills from
    # packages, such as a Home Manager module.
    install -Dm644 skill/SKILL.md $out/share/fluxer-cli/skills/fluxer/SKILL.md
  ''
  + lib.optionalString isLinux ''
    patchelf --set-interpreter ${dynamicLinker} $out/bin/fluxer-cli
  ''
  + ''
    runHook postInstall
  '';

  # IMPORTANT: strip turns a JIT `bun build --compile` executable back into
  # plain bun. An AOT executable survived strip in a test, but nothing is
  # gained by the risk.
  dontStrip = true;

  doInstallCheck = true;
  installCheckPhase = ''
    runHook preInstallCheck
    $out/bin/fluxer-cli skill | grep -q '^name: fluxer$'
    # The installed skill folder holds the same file that the binary prints.
    $out/bin/fluxer-cli skill | cmp - $out/share/fluxer-cli/skills/fluxer/SKILL.md
    $out/bin/fluxer-cli help | grep -q 'fluxer-cli send'
    status=0
    FLUXER_DESKTOP_STORE=/nonexistent/store.sqlite3 $out/bin/fluxer-cli whoami 2> whoami.err || status=$?
    [ "$status" -eq 1 ]
    grep -q '/nonexistent/store.sqlite3' whoami.err
    status=0
    $out/bin/fluxer-cli read not-an-id 2> read.err || status=$?
    [ "$status" -eq 2 ]
    runHook postInstallCheck
  '';

  meta = {
    description = "Read and send Fluxer messages as the user signed in to the Fluxer desktop app";
    license = lib.licenses.bsd0;
    mainProgram = "fluxer-cli";
    platforms = bun-aot.meta.platforms;
  };
}
