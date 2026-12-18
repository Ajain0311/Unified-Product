const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  { ignores: ['backend/**', 'website/**', 'tools/**', 'dist/**', 'android/**', 'ios/**', '.expo/**'] },
]);
