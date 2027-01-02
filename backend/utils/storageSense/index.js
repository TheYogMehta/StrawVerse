"use strict";

const config = require("./config");
const roots = require("./roots");
const scanner = require("./scanner");
const rules = require("./rules");
const cleaner = require("./cleaner");
const scheduler = require("./scheduler");

module.exports = {
  ...config,
  ...roots,
  ...scanner,
  ...rules,
  ...cleaner,
  ...scheduler,
};
