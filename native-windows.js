"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createHash, randomUUID } = require("node:crypto");

// Use an executable instead of cmd.exe and pin both paths at registration.
// Only the native messaging pipes are inherited. Browser arguments never
// become shell commands or Node options.
module.exports = function windowsHost(dir, script) {
  const quote = value => '@"' + value.replaceAll('"','""') + '"';
  const source = [
    "using System.Diagnostics;",
    "class GeckoHost {",
    "  static int Main() {",
    "    System.Console.InputEncoding = new System.Text.UTF8Encoding(false);",
    "    var options = new ProcessStartInfo();",
    "    options.FileName = " + quote(process.execPath) + ";",
    "    options.Arguments = " + quote('"'+script+'" --host') + ";",
    "    options.UseShellExecute = false;",
    "    options.CreateNoWindow = true;",
    "    options.EnvironmentVariables.Remove(\"NODE_OPTIONS\");",
    "    options.EnvironmentVariables.Remove(\"NODE_PATH\");",
    "    options.RedirectStandardInput = true;",
    "    options.RedirectStandardOutput = true;",
    "    var input = new System.IO.BinaryReader(System.Console.OpenStandardInput());",
    "    int size = input.ReadInt32();",
    "    if (size < 1 || size > 1024) return 1;",
    "    byte[] data = input.ReadBytes(size);",
    "    if (data.Length != size) return 1;",
    "    using (var host = Process.Start(options)) {",
    "      using (var writer = new System.IO.BinaryWriter(host.StandardInput.BaseStream)) {",
    "        writer.Write(size); writer.Write(data);",
    "      }",
    "      host.StandardOutput.BaseStream.CopyTo(System.Console.OpenStandardOutput());",
    "      host.WaitForExit();",
    "      return host.ExitCode;",
    "    }",
    "  }",
    "}"
  ].join("\r\n");
  const tag = createHash("sha256").update(source).digest("hex").slice(0,20);
  const target = path.join(dir,"gecko-mcp-"+tag+".exe");
  if (fs.existsSync(target)) return target;
  const compiler = path.join(process.env.SystemRoot,"Microsoft.NET","Framework64","v4.0.30319","csc.exe");
  const temp = path.join(dir, randomUUID());
  try {
    fs.writeFileSync(temp+".cs","\ufeff"+source,{flag:"wx"});
    execFileSync(compiler,["/nologo","/target:exe","/out:"+temp+".exe",temp+".cs"],{windowsHide:true,timeout:15000});
    try { fs.renameSync(temp+".exe",target); }
    catch(e){ if(!fs.existsSync(target))throw e; }
    return target;
  } finally {
    for(const suffix of [".cs",".exe"]) fs.rmSync(temp+suffix,{force:true});
  }
};
