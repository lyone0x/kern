# Windows release by default. Delegate to one script so PowerShell and Make agree.
BUILD = powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/build.ps1

build: FORCE
	$(BUILD)

dev: FORCE
	$(BUILD) -Development

# Packaging is opt-in: the default dist directory still contains just two exe files.
package: build
	powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/package.ps1

clean: FORCE
	$(BUILD) -CleanOnly

# Also works with Microsoft's nmake. Rebuild even if a build/ directory exists.
FORCE:
