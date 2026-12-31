#!/usr/bin/env node
import { main, UserError } from "../src/cli.mjs";

try {
  console.log(main(process.argv.slice(2)));
} catch (error) {
  if (!(error instanceof UserError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
