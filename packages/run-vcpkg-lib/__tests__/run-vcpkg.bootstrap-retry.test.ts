// Copyright (c) 2019-2020-2021-2022 Luca Cappa
// Released under the term specified in file LICENSE.txt
// SPDX short identifier: MIT

import * as globals from '../src/vcpkg-globals'
import * as testutils from './utils'
import * as path from 'path'
import * as mock from './mocks'
import * as utils from '@lukka/base-util-lib';

// Arrange.
const isWin = process.platform === "win32";
const gitRef = '1234567890123456789012345678901234567890'
const gitPath = '/usr/local/bin/git';
const vcpkgRoot = '/path/to/vcpkg';
const vcpkgExeName = isWin ? "vcpkg.exe" : "vcpkg";
const vcpkgExePath = path.join(vcpkgRoot, vcpkgExeName);
const prefix = isWin ? "cmd.exe /c " : "/bin/bash -c ";
const bootstrapName = isWin ? "bootstrap-vcpkg.bat" : "bootstrap-vcpkg.sh";

mock.VcpkgMocks.isVcpkgSubmodule = false;
mock.VcpkgMocks.vcpkgRoot = vcpkgRoot;
mock.VcpkgMocks.vcpkgExePath = vcpkgExePath;
mock.VcpkgMocks.vcpkgExeExists = false;

jest.spyOn(utils.BaseUtilLib.prototype, 'readFile').mockImplementation(
  function (this: utils.BaseUtilLib, file: string): string {
    if (testutils.areEqualVerbose(file, path.join(vcpkgRoot, globals.vcpkgLastBuiltCommitId))) {
      return gitRef;
    }
    else
      throw `readFile called with unexpected file name: '${file}'.`;
  });

jest.spyOn(utils.BaseUtilLib.prototype, 'setEnvVar').mockImplementation(
  function (this: utils.BaseUtilLib, name: string, value: string): void {
  });

import { VcpkgRunner } from '../src/vcpkg-runner';

mock.inputsMocks.reset();

// The answers of the commands, where the bootstrap exits with 'bootstrapExitCode'.
function answers(bootstrapExitCode: number): testutils.BaseLibAnswers {
  return {
    "exec": {
      [`${gitPath}`]:
        { code: 0, stdout: "git output" },
      [`${gitPath} rev-parse HEAD`]:
        { code: 0, stdout: gitRef },
      [`${gitPath} clone https://github.com/microsoft/vcpkg.git -n .`]:
        { 'code': 0, 'stdout': 'this is git clone ... output' },
      [`${gitPath} submodule status ${vcpkgRoot}`]:
        { 'code': 0, stdout: 'this is git submodule output' },
      [`${gitPath} checkout --force ${gitRef}`]:
        { 'code': 0, 'stdout': `this is git checkout ${gitRef} output` },
      [`chmod +x ${path.join(vcpkgRoot, "bootstrap-vcpkg.sh")}`]:
        { 'code': 0, 'stdout': 'this is the output of chmod +x bootstrap' },
      [`${prefix}${path.join(vcpkgRoot, bootstrapName)}`]:
        { 'code': bootstrapExitCode, 'stdout': 'this is the output of bootstrap-vcpkg' }
    },
    "exist": {
      [vcpkgRoot]: true,
    },
    "stats": {
      [vcpkgExePath]: true,
      [vcpkgRoot]: true,
    },
    'which': {
      'git': '/usr/local/bin/git',
      'sh': '/bin/bash',
      'chmod': '/bin/chmod',
      'cmd.exe': 'cmd.exe',
      [vcpkgExePath]: vcpkgExePath
    },
  };
}

const bootstrapCommand = `${prefix}${path.join(vcpkgRoot, bootstrapName)}`;
let getResponseSpy: jest.SpyInstance;

beforeEach(() => {
  (mock.exportedBaselib.warning as jest.Mock).mockClear();
  (mock.exportedBaselib.error as jest.Mock).mockClear();
  // Every execution of a command looks up its answer once, so the lookups count the executions.
  getResponseSpy = jest.spyOn(mock.answersMocks, 'getResponse');
  getResponseSpy.mockClear();
});

// How many times the bootstrap command was executed.
function bootstrapRuns(): number {
  return getResponseSpy.mock.calls.filter(([type, key]) => type === 'exec' && key === bootstrapCommand).length;
}

// The runner, and the mock of its wait between the bootstrap attempts (not what is tested).
async function createRunner(): Promise<{ vcpkg: VcpkgRunner, sleepMock: jest.SpyInstance }> {
  const baseUtil = new utils.BaseUtilLib(mock.exportedBaselib);
  const vcpkg = await VcpkgRunner.create(
    baseUtil,
    vcpkgRoot,
    null,
    gitRef,
    false,
    false,
    [],
    null,
    [],
    null,
    null);
  // HACK: any to access private fields.
  const sleepMock = jest.spyOn(vcpkg as any, 'sleep').mockResolvedValue(undefined);
  return { vcpkg, sleepMock };
}

testutils.testWithHeader('run-vcpkg must run the bootstrap again after a delay when it fails, and succeed when the second run does.', async () => {
  mock.answersMocks.reset(answers(1));
  const { vcpkg, sleepMock } = await createRunner();
  // The bootstrap succeeds when it is run again after the delay.
  sleepMock.mockImplementation(async () => {
    mock.answersMocks.reset(answers(0));
  });

  // Act.
  await vcpkg.run();

  // Assert.
  expect(bootstrapRuns()).toBe(2);
  expect(sleepMock).toHaveBeenCalledTimes(1);
  expect(sleepMock).toHaveBeenCalledWith(30000);
  expect(mock.exportedBaselib.warning).toHaveBeenCalledTimes(1);
  expect(mock.exportedBaselib.error).toHaveBeenCalledTimes(0);
});

testutils.testWithHeader('run-vcpkg must fail when the bootstrap fails again after the delay, and not run it a third time.', async () => {
  mock.answersMocks.reset(answers(1));
  const { vcpkg, sleepMock } = await createRunner();
  sleepMock.mockImplementation(async () => {
    mock.answersMocks.reset(answers(2));
  });

  // Act and assert.
  await expect(vcpkg.run()).rejects.toThrow("Last command execution failed with error code '2'.");
  expect(bootstrapRuns()).toBe(2);
  expect(sleepMock).toHaveBeenCalledTimes(1);
  expect(sleepMock).toHaveBeenCalledWith(30000);
  expect(mock.exportedBaselib.warning).toHaveBeenCalledTimes(1);
  expect(mock.exportedBaselib.error).toHaveBeenCalledTimes(1);
});

testutils.testWithHeader('run-vcpkg must not wait or warn when the bootstrap succeeds the first time.', async () => {
  mock.answersMocks.reset(answers(0));
  const { vcpkg, sleepMock } = await createRunner();

  // Act.
  await vcpkg.run();

  // Assert.
  expect(bootstrapRuns()).toBe(1);
  expect(sleepMock).toHaveBeenCalledTimes(0);
  expect(mock.exportedBaselib.warning).toHaveBeenCalledTimes(0);
  expect(mock.exportedBaselib.error).toHaveBeenCalledTimes(0);
});
