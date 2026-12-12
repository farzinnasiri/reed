SHELL := /bin/bash
.DEFAULT_GOAL := help

# Expo CLI serves the existing interactive workflow; agent-cli adds agent reports and skills.
EXPO_AGENT_VERSION := 1.0.25
EXPO_AGENT := pnpm --silent dlx @expo/agent-cli@$(EXPO_AGENT_VERSION)
EXPO_AGENT_ENV := EXPO_NO_DOTENV=1 REED_APP_VARIANT=development
PLATFORM ?= ios
ARGS ?= help

.PHONY: agent agent-setup agent-status agent-plan agent-start agent-skills agent-help

agent: ## Run the pinned agent CLI, e.g. make agent ARGS="runtime:errors --json"
	@$(EXPO_AGENT_ENV) $(EXPO_AGENT) $(ARGS)

agent-setup: ## Refresh project instructions, package skills and SDK docs for Codex/Claude
	@$(EXPO_AGENT_ENV) $(EXPO_AGENT) agents:setup --yes --project --agent codex --agent claude-code --no-plugins --json

agent-status: ## Inspect project/native compatibility without starting or building the app
	@$(EXPO_AGENT_ENV) $(EXPO_AGENT) status --json

agent-plan: ## Inspect the native dev plan without executing it; PLATFORM=ios|android|web
	@case "$(PLATFORM)" in ios|android|web) ;; *) echo "PLATFORM must be ios, android or web" >&2; exit 1 ;; esac
	@$(EXPO_AGENT_ENV) $(EXPO_AGENT) dev --$(PLATFORM) --dev-client --plan --json

agent-start: ## Metro + package skill sync for the installed client; saved EAS development settings
	@$(EXPO_AGENT_ENV) pnpm --silent dlx eas-cli@25.2.0 env:exec development '$(EXPO_AGENT) start --dev-client --lan $(if $(PORT),--port $(PORT))' --non-interactive

agent-skills: ## Refresh dependency-provided skill links and their AGENTS.md index
	@$(EXPO_AGENT_ENV) $(EXPO_AGENT) skills:sync --agent codex --agent claude-code --json

agent-help: ## Show the project-specific agent workflow
	@cat docs/EXPO-AGENT.md

ENV ?= dev
ENV_FILE := .env.$(ENV)
CONVEX_TARGET := $(if $(filter prod production,$(ENV)),prod,dev)
EAS_ENV := $(if $(filter prod production,$(ENV)),production,development)

.PHONY: help install dev expo-go expo-dev expo-dev-clean expo-dev-tunnel expo expo-clean \
 control-panel run convex-dev convex-codegen convex-deploy convex-env-push \
 env-check env-show eas-env-sync android-dev-client android-arm-dev android-arm-prod \
 ios-device-register ios-dev-client ios-metro ios-testflight ios-testflight-status ios-update

help:
	@echo 'Agents: make agent-status, make agent-plan PLATFORM=ios|android, make agent-start'
	@echo 'Agent setup and guide: make agent-setup, make agent-help'
	@echo "Daily development"
	@echo "  make dev                  # browser at https://reed.localhost"
	@echo "  make expo-dev             # Metro + installed development client; iOS and Android"
	@echo "  make expo-dev-clean       # same client, with Metro cache cleared"
	@echo "  make expo-go              # optional Expo Go preview; supported native modules only"
	@echo ""
	@echo "Cloud builds and standalone testing"
	@echo "  make ios-device-register  # register an iPhone once for direct installation"
	@echo "  make ios-dev-client       # build Reed Development in EAS; reinstall after native changes"
	@echo "  make android-dev-client   # build the Android development client in EAS"
	@echo "  make ios-testflight       # build standalone Reed + upload to TestFlight"
	@echo "  make ios-testflight-status # check Apple processing and beta availability"
	@echo "  make ios-update MESSAGE=\"...\" # send JavaScript to TestFlight builds over the air"
	@echo "  make android-arm-dev      # standalone Reed Dev APK, development backend, no Metro"
	@echo "  make android-arm-prod     # standalone Reed APK, production backend; explicit release work"
	@echo ""
	@echo "Setup and backend (run only when needed)"
	@echo "  make install              # pnpm install"
	@echo "  make eas-env-sync ENV=dev  # send public app settings to EAS development"
	@echo "  make convex-dev           # sync and watch the development backend"
	@echo "  make convex-codegen ENV=dev|prod"
	@echo "  make convex-env-push ENV=dev|prod"
	@echo "  make convex-deploy        # deploy the production backend"
	@echo "  make control-panel ENV=dev|prod"
	@echo "  make env-show ENV=dev|prod # show selected file/deployment names, not values"
	@echo ""
	@echo "Compatibility: ios-metro = expo-dev; expo/expo-clean keep the older local-env launcher."

env-check:
	@test -f "$(ENV_FILE)" || (echo "Missing $(ENV_FILE)"; exit 1)

env-show: env-check
	@echo "ENV=$(ENV)"
	@echo "ENV_FILE=$(ENV_FILE)"
	@echo "CONVEX_TARGET=$(CONVEX_TARGET)"
	@echo "EAS_ENV=$(EAS_ENV)"

install:
	pnpm install --frozen-lockfile
dev:
	portless reed --force sh -c 'pnpm run web:dev --port "$$PORT"'

# Native launch modes are explicit. Both clients and Metro use EAS development settings.
expo-go:
	pnpm run expo:go

expo-dev:
	pnpm run expo:dev

expo-dev-clean:
	pnpm run expo:dev:clean

# Metro for development clients on another network (cell data, another Wi-Fi), through Expo's tunnel.
expo-dev-tunnel:
	pnpm run expo:dev:tunnel

# Compatibility with the original local-env workflow; prefer expo-dev for the installed client.
expo: env-check
	@set -a; source "$(ENV_FILE)"; set +a; \
	REED_ENV_FILE="$(ENV_FILE)" pnpm start

expo-clean: env-check
	@set -a; source "$(ENV_FILE)"; set +a; \
	REED_ENV_FILE="$(ENV_FILE)" pnpm exec expo start -c

run:
	@:

control-panel: env-check
	@set -a; source "$(ENV_FILE)"; set +a; \
	test -n "$$EXPO_PUBLIC_CONVEX_URL" || (echo "EXPO_PUBLIC_CONVEX_URL is missing in $(ENV_FILE)"; exit 1); \
	VITE_CONVEX_URL="$$EXPO_PUBLIC_CONVEX_URL" pnpm --dir control-panel run dev

convex-dev:
	@test -f ".env.dev" || (echo "Missing .env.dev"; exit 1)
	pnpm run convex:dev --env-file .env.dev

convex-codegen: env-check
	pnpm run convex:codegen

convex-deploy:
	@test -f ".env.prod" || (echo "Missing .env.prod"; exit 1)
	@$(MAKE) convex-env-push ENV=prod
	pnpm run convex:deploy --env-file .env.prod

convex-env-push: env-check
	@set -e; set -a; source "$(ENV_FILE)"; set +a; \
	test -n "$$CLERK_JWT_ISSUER_DOMAIN" || (echo "CLERK_JWT_ISSUER_DOMAIN is missing in $(ENV_FILE)"; exit 1); \
	pnpm exec convex env set --deployment "$(CONVEX_TARGET)" CLERK_JWT_ISSUER_DOMAIN "$$CLERK_JWT_ISSUER_DOMAIN"; \
	if [ -n "$$XAI_API_KEY" ]; then pnpm exec convex env set --deployment "$(CONVEX_TARGET)" XAI_API_KEY "$$XAI_API_KEY"; fi; \
	if [ -n "$$OPENROUTER_API_KEY" ]; then printf '%s' "$$OPENROUTER_API_KEY" | pnpm exec convex env set --deployment "$(CONVEX_TARGET)" OPENROUTER_API_KEY; fi; \
	if [ -n "$$OPENAI_API_KEY" ]; then pnpm exec convex env set --deployment "$(CONVEX_TARGET)" OPENAI_API_KEY "$$OPENAI_API_KEY"; fi; \
	if [ -n "$$GOOGLE_API_KEY" ]; then pnpm exec convex env set --deployment "$(CONVEX_TARGET)" GOOGLE_API_KEY "$$GOOGLE_API_KEY"; fi; \
	if [ -n "$$GEMINI_API_KEY" ]; then pnpm exec convex env set --deployment "$(CONVEX_TARGET)" GEMINI_API_KEY "$$GEMINI_API_KEY"; fi; \
	if [ -n "$$LANGFUSE_SECRET_KEY" ]; then pnpm exec convex env set --deployment "$(CONVEX_TARGET)" LANGFUSE_SECRET_KEY "$$LANGFUSE_SECRET_KEY"; fi; \
	if [ -n "$$LANGFUSE_PUBLIC_KEY" ]; then pnpm exec convex env set --deployment "$(CONVEX_TARGET)" LANGFUSE_PUBLIC_KEY "$$LANGFUSE_PUBLIC_KEY"; fi; \
	if [ -n "$$LANGFUSE_BASE_URL" ]; then pnpm exec convex env set --deployment "$(CONVEX_TARGET)" LANGFUSE_BASE_URL "$$LANGFUSE_BASE_URL"; fi; \
	if [ -n "$$POSTHOG_PROJECT_TOKEN" ]; then pnpm exec convex env set --deployment "$(CONVEX_TARGET)" POSTHOG_PROJECT_TOKEN "$$POSTHOG_PROJECT_TOKEN"; fi; \
	if [ -n "$$POSTHOG_HOST" ]; then pnpm exec convex env set --deployment "$(CONVEX_TARGET)" POSTHOG_HOST "$$POSTHOG_HOST"; fi; \
	if [ -n "$$REED_CONTROL_PANEL_SECRET" ]; then pnpm exec convex env set --deployment "$(CONVEX_TARGET)" REED_CONTROL_PANEL_SECRET "$$REED_CONTROL_PANEL_SECRET"; fi

eas-env-sync: env-check
	@set -e; set -a; source "$(ENV_FILE)"; set +a; \
	test -n "$$EXPO_PUBLIC_CONVEX_URL" || (echo "EXPO_PUBLIC_CONVEX_URL is missing in $(ENV_FILE)"; exit 1); \
	test -n "$$EXPO_PUBLIC_CONVEX_SITE_URL" || (echo "EXPO_PUBLIC_CONVEX_SITE_URL is missing in $(ENV_FILE)"; exit 1); \
	test -n "$$EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY" || (echo "EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY is missing in $(ENV_FILE)"; exit 1); \
	case "$(EAS_ENV):$$EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY" in development:pk_test_*|production:pk_live_*) ;; *) echo "Clerk publishable key does not match $(EAS_ENV)"; exit 1;; esac; \
	pnpm dlx eas-cli@25.2.0 env:create "$(EAS_ENV)" --name EXPO_PUBLIC_CONVEX_URL --value "$$EXPO_PUBLIC_CONVEX_URL" --visibility plaintext --scope project --force --non-interactive; \
	pnpm dlx eas-cli@25.2.0 env:create "$(EAS_ENV)" --name EXPO_PUBLIC_CONVEX_SITE_URL --value "$$EXPO_PUBLIC_CONVEX_SITE_URL" --visibility plaintext --scope project --force --non-interactive; \
	pnpm dlx eas-cli@25.2.0 env:create "$(EAS_ENV)" --name EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY --value "$$EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY" --visibility plaintext --scope project --force --non-interactive

android-dev-client:
	pnpm run android:dev-client

android-arm-dev:
	@$(MAKE) eas-env-sync ENV=dev
	@set -a; source ".env.dev"; set +a; \
	REED_APP_VARIANT="dev" REED_ENV_FILE=".env.dev" pnpm dlx eas-cli@25.2.0 build -p android -e arm64Dev

android-arm-prod:
	@$(MAKE) eas-env-sync ENV=prod
	@set -a; source ".env.prod"; set +a; \
	REED_APP_VARIANT="production" REED_ENV_FILE=".env.prod" pnpm dlx eas-cli@25.2.0 build -p android -e arm64Prod

ios-device-register:
	pnpm run ios:device-register

ios-dev-client:
	pnpm run ios:dev-client

ios-metro: expo-dev

ios-testflight:
	pnpm run ios:testflight

ios-testflight-status:
	pnpm run ios:testflight:status

ios-update:
	@test -n "$(MESSAGE)" || (echo 'Usage: make ios-update MESSAGE="what changed"' && exit 1)
	pnpm run ios:update "$(MESSAGE)"

.PHONY: typecheck
typecheck:
	pnpm run typecheck

.PHONY: lint
lint:
	pnpm run lint

.PHONY: test
test:
	pnpm run test

.PHONY: doctor
doctor:
	pnpm run doctor
