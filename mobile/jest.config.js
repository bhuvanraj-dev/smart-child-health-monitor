module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  testMatch: ["**/__tests__/**/*.test.ts"],
  transform: {
    "^.+\\.tsx?$": [
      "ts-jest",
      {
        tsconfig: {
          jsx: "react-jsx",
          types: ["jest", "node"]
        }
      }
    ]
  },
  moduleNameMapper: {
    "^react-native$": "<rootDir>/__tests__/mocks/react-native.ts",
    "^expo-secure-store$": "<rootDir>/__tests__/mocks/expo-secure-store.ts",
    "^expo-constants$": "<rootDir>/__tests__/mocks/expo-constants.ts",
    "^@react-native-async-storage/async-storage$": "<rootDir>/__tests__/mocks/async-storage.ts"
  }
};
