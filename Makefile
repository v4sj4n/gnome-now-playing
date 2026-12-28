UUID := notchbar@vasjan.com
PREFIX ?= /usr
DESTDIR ?=
EXTENSIONS := $(DESTDIR)$(PREFIX)/share/gnome-shell/extensions
FILES := $(wildcard extension/*.js extension/tabs/*.js extension/ui/*.js extension/services/*.js extension/icons/*.svg extension/icons/*.png) \
         extension/metadata.json extension/stylesheet.css LICENSE NOTICE
SCHEMAS := extension/schemas/org.gnome.shell.extensions.notchbar.gschema.xml extension/schemas/gschemas.compiled
TESTS := $(wildcard tests/*.js)
# Files that live inside extension/ and keep their relative layout in the zip
# and on install; LICENSE and NOTICE sit at the repository root.
EXT_FILES := $(filter extension/%,$(FILES) $(SCHEMAS))
ZIP_FILES := $(patsubst extension/%,%,$(filter-out %.compiled,$(EXT_FILES)))

# Old files are unlinked, not overwritten: a running shell has the compiled schema mapped into
# memory, and crashes when it changes under it.
# System-wide, for packages: make install DESTDIR=...
install: $(SCHEMAS)
	install -d "$(EXTENSIONS)/$(UUID)"
	cd extension && cp -rp --parents --remove-destination $(patsubst extension/%,%,$(EXT_FILES)) "$(EXTENSIONS)/$(UUID)"
	install -m644 LICENSE NOTICE "$(EXTENSIONS)/$(UUID)"

# For the current user
install-user: install-devices
	$(MAKE) install DESTDIR= PREFIX="$(HOME)/.local"

install-devices:
	@if [ -d devices ]; then \
		install -d "$(HOME)/.local/share/notchbar/devices"; \
		cp -rp --remove-destination devices/. "$(HOME)/.local/share/notchbar/devices/"; \
	fi

# Without the compiled schema: GNOME Shell compiles it on install.
zip: $(UUID).shell-extension.zip

$(UUID).shell-extension.zip: $(FILES) $(SCHEMAS)
	rm -f $@
	@if command -v zip >/dev/null; then \
		(cd extension && zip -q ../$@ $(ZIP_FILES)) && zip -qj $@ LICENSE NOTICE; \
	else \
		bsdtar --format zip -cf $@ LICENSE NOTICE -C extension $(ZIP_FILES); \
	fi

extension/schemas/gschemas.compiled: $(filter %.xml,$(SCHEMAS))
	glib-compile-schemas --strict extension/schemas

check:
	@set -e; for test in $(TESTS); do \
		echo "== $$test"; \
		gjs -m $$test; \
	done

.PHONY: install install-user install-devices zip check
