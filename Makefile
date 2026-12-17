# ChenDB: development tasks.
#
# The engine has no runtime dependencies; `make test-engine` runs against a
# bare interpreter. Everything else needs the venv created by `make install`.

PYTHON  ?= python3
VENV    ?= .venv
BIN     := $(VENV)/bin
NPM     := npm --prefix visualizer

.DEFAULT_GOAL := help
.PHONY: help install engine server ui test test-engine test-api test-ui \
        lint lint-py lint-ui ui-ci typecheck bench bench-all example examples \
        types types-check demo-sql wasm ci clean

help:  ## Show this help
	@grep -hE '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) \
		| awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[1m%-14s\033[0m %s\n", $$1, $$2}'

install:  ## Create the venv and install everything
	$(PYTHON) -m venv $(VENV)
	$(BIN)/pip install -q --upgrade pip
	$(BIN)/pip install -q -e '.[server,dev]'
	$(NPM) install
	@echo "Ready. Try: make engine"

engine:  ## Interactive storage explorer (no dependencies needed)
	$(PYTHON) -m engine demo.chendb

server:  ## Start the HTTP + WebSocket API on 127.0.0.1:8000
	$(BIN)/python -m engine.server --workspace workspace

ui:  ## Start the visualizer on localhost:5173
	$(NPM) run dev

wasm:  ## Build and serve the browser-only build (engine included, no server)
	$(NPM) run preview:wasm

# One prerequisite per CI job, so nothing runs twice and nothing is missed:
# `examples` stands in for the engine job (it runs them on $(PYTHON) rather
# than the venv, which is that job's whole point), the three after it are the
# python job, and `ui-ci` is the frontend job entire. This line used to
# promise the same thing while quietly omitting both Vite builds and the WASM
# manifest assertions, which are the two steps most likely to fail and were
# the two nobody could run. `lint-py` rather than `lint`, and `test-engine`
# rather than `test`, because `ui-ci` already carries the frontend's linter,
# formatter and tests.
ci: examples lint-py test-engine types-check ui-ci  ## Everything the three CI jobs run

test: test-engine test-ui  ## Run every test

# CHENDB_REQUIRE_NODE turns the demo-SQL guard's "node is missing, skip" into
# a failure, as CI does. `make install` installs the frontend too, so anyone
# who can reach this target already has node, and a guard that goes quiet
# locally is a demo button that ships broken. A bare `pytest` still skips,
# which is what that branch was written for.
test-engine:  ## Python tests (engine, API, recovery)
	CHENDB_REQUIRE_NODE=1 $(BIN)/python -m pytest -q

test-api:  ## API and WebSocket tests only
	$(BIN)/python -m pytest -q tests/integration

test-ui:  ## Frontend component tests
	$(NPM) test

demo-sql:  ## Print every SQL statement the visualizer's buttons produce
	node scripts/emit_demo_sql.ts

lint: lint-py lint-ui  ## Every linter and formatter, both languages

lint-py:  ## Ruff over the Python sources
	$(BIN)/ruff check engine tests benchmarks examples scripts visualizer/src/lib
	$(BIN)/ruff format --check engine tests benchmarks examples scripts visualizer/src/lib

lint-ui:  ## ESLint and Prettier over the frontend
	$(NPM) run lint
	$(NPM) run format:check

ui-ci:  ## Everything CI's frontend job runs, including both builds
	$(NPM) run ci

typecheck:  ## TypeScript typecheck
	$(NPM) run typecheck

bench:  ## Measure diagnostics and storage overhead
	$(BIN)/python benchmarks/trace_overhead.py

bench-all:  ## Run every benchmark, in the order they were written
	@for f in benchmarks/trace_overhead.py benchmarks/index_vs_scan.py \
	          benchmarks/buffer_pool.py benchmarks/btree_inserts.py \
	          benchmarks/joins.py benchmarks/transactions.py \
	          benchmarks/recovery.py; do \
		echo; echo "=== $$f"; $(BIN)/python "$$f" || exit 1; \
	done

example:  ## Narrated walkthrough of the storage engine
	$(BIN)/python examples/milestone1_storage.py

examples:  ## Run every narrated walkthrough, as CI does
	@for f in examples/*.py; do \
		printf '%-44s' "$$f"; \
		$(PYTHON) "$$f" > /dev/null && echo ok || { echo FAILED; exit 1; }; \
	done

types:  ## Regenerate TypeScript types from the OpenAPI schema
	$(BIN)/python scripts/generate_api_types.py

types-check:  ## Fail if the committed types have drifted from the live schema
	@$(BIN)/python scripts/generate_api_types.py > /dev/null
	@git diff --exit-code -- docs/openapi.json visualizer/src/types/api.ts \
		|| { echo "api.ts is stale, run 'make types' and commit"; exit 1; }

coverage:  ## Python tests with a coverage report
	$(BIN)/python -m pytest -q --cov=engine --cov-report=term-missing

clean:  ## Remove build artefacts and generated databases
	rm -rf .pytest_cache .ruff_cache .coverage htmlcov visualizer/dist
	find . -name __pycache__ -type d -prune -exec rm -rf {} +
	find . -name '*.chendb' -delete
