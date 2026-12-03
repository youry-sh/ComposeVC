

const fs = require("fs");

const path = require("path");

const {
  LIMITS,
  MAX_SLUG_CHARS,
  MAX_DESCRIPTION_CHARS,
  MAX_NAME_CHARS,
  isValidSlug,
  parseSkillMarkdown,
  validateSkill,
  hashContent,
  emptyFrontmatter,
} = require("../skillsCore.cjs");

module.exports = { fs, path, LIMITS, MAX_SLUG_CHARS, MAX_DESCRIPTION_CHARS, MAX_NAME_CHARS, isValidSlug, parseSkillMarkdown, validateSkill, hashContent, emptyFrontmatter };
