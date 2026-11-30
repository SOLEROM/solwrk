#!/usr/bin/env bash
# Stand-in for the `claude` binary in tests: shows how it was launched, then echoes input.
echo "FAKE-CLAUDE argc=$#"
while [ $# -gt 0 ]; do
  case "$1" in
    --name) echo "name=$2"; shift 2 ;;
    --permission-mode) echo "mode=$2"; shift 2 ;;
    --model) echo "model=$2"; shift 2 ;;
    --append-system-prompt) echo "prompt-bytes=${#2}"; shift 2 ;;
    --allowedTools) shift; tools=""; while [ $# -gt 0 ] && [ "${1#--}" = "$1" ]; do tools="$tools $1"; shift; done; echo "tools=$tools" ;;
    --disallowedTools) shift; denied=""; while [ $# -gt 0 ] && [ "${1#--}" = "$1" ]; do denied="$denied $1"; shift; done; echo "disallowed=$denied" ;;
    *) echo "boot=${1:0:40}"; shift ;;
  esac
done
[ -n "$ANTHROPIC_BASE_URL" ] && echo "local=$ANTHROPIC_BASE_URL token=$ANTHROPIC_AUTH_TOKEN key=[$ANTHROPIC_API_KEY] bedrock=[$CLAUDE_CODE_USE_BEDROCK] alias=[$ANTHROPIC_MODEL]"
echo "env WRK_ROLE=$WRK_ROLE WRK_FRONT=$WRK_FRONT cwd=$PWD"
[ -n "$FAKE_CLAUDE_EXIT" ] && exit "$FAKE_CLAUDE_EXIT"
exec cat
