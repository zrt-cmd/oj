.PHONY: dev check build export offline
PYTHON ?= python

dev:
	$(PYTHON) scripts/dev_school.py

check:
	$(PYTHON) scripts/check_project.py

export:
	$(PYTHON) scripts/export_catalog.py

build: export
	cd web && VITE_API_MODE=school npm run build

offline:
	VITE_API_MODE=offline $(PYTHON) scripts/dev.py
