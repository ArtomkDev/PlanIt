const Module = require('node:module');
const path = require('node:path');
const babel = require('@babel/core');

const filePath = path.resolve(__dirname, '../src/utils/storage.js');
const transformed = babel.transformFileSync(filePath, {
  plugins: ['@babel/plugin-transform-modules-commonjs'],
}).code;

const loadStorageModule = (storage) => {
  const testModule = new Module(filePath, module);
  testModule.filename = filePath;
  testModule.paths = Module._nodeModulePaths(path.dirname(filePath));
  const originalRequire = testModule.require.bind(testModule);
  testModule.require = request => request === '@react-native-async-storage/async-storage'
    ? { __esModule: true, default: storage.api }
    : originalRequire(request);
  testModule._compile(transformed, filePath);
  return testModule.exports;
};

const makeStorage = () => {
  const values = new Map();
  const failNextSet = new Set();
  return {
    values,
    failNextSet,
    api: {
      async getItem(key) {
        return values.has(key) ? values.get(key) : null;
      },
      async getAllKeys() { return [...values.keys()]; },
      async multiGet(keys) { return Promise.all(keys.map(async key => [key, await this.getItem(key)])); },
      async multiSet(entries) {
        for (const [key, value] of entries) await this.setItem(key, value);
      },
      async setItem(key, value) {
        if (failNextSet.delete(key)) {
          const error = new Error(`Injected write failure: ${key}`);
          error.code = 'test/write-failed';
          throw error;
        }
        values.set(key, value);
      },
      async removeItem(key) {
        values.delete(key);
      },
    },
  };
};

module.exports = { makeStorage, loadStorageModule };
