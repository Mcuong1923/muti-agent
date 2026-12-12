// Windows 10+: đưa CLI vào Job ngay trong CreateProcess, trước lệnh đầu tiên.
// PowerShell hệ thống nạp Win32 API mà không cần cài addon theo phiên bản Node.
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { windowsArg } from './process.mjs';

const native = `
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class HqJob {
    [StructLayout(LayoutKind.Sequential)]
    struct Startup {
        public int cb;
        public IntPtr reserved, desktop, title;
        public int x, y, width, height, charsX, charsY, fill, flags;
        public short show, reservedSize;
        public IntPtr reservedData, stdin, stdout, stderr, attributes;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct ProcessInfo { public IntPtr process, thread; public int pid, tid; }
    [StructLayout(LayoutKind.Sequential)]
    struct Accounting {
        public long userTime, kernelTime, periodUser, periodKernel;
        public uint faults, total, active, terminated;
    }

    [DllImport("kernel32", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern IntPtr CreateJobObject(IntPtr security, string name);
    [DllImport("kernel32", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern IntPtr OpenJobObject(uint access, bool inherit, string name);
    [DllImport("kernel32", SetLastError=true)]
    static extern bool SetInformationJobObject(IntPtr job, int kind, IntPtr data, int size);
    [DllImport("kernel32", SetLastError=true)]
    static extern bool QueryInformationJobObject(IntPtr job, int kind, out Accounting data, int size, IntPtr returned);
    [DllImport("kernel32", SetLastError=true)]
    static extern bool TerminateJobObject(IntPtr job, uint code);
    [DllImport("kernel32", SetLastError=true)]
    static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
    [DllImport("kernel32")]
    static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32", SetLastError=true)]
    static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute, IntPtr job, IntPtr size, IntPtr previous, IntPtr returned);
    [DllImport("kernel32", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern bool CreateProcess(string file, StringBuilder command, IntPtr processSecurity, IntPtr threadSecurity, bool inherit, int flags, IntPtr env, string cwd, ref Startup startup, out ProcessInfo child);
    [DllImport("kernel32")] static extern IntPtr GetStdHandle(int id);
    [DllImport("kernel32", SetLastError=true)] static extern bool SetHandleInformation(IntPtr h, int mask, int flags);
    [DllImport("kernel32")] static extern uint WaitForSingleObject(IntPtr handle, uint timeout);
    [DllImport("kernel32", SetLastError=true)] static extern bool GetExitCodeProcess(IntPtr process, out int code);
    [DllImport("kernel32")] static extern bool CloseHandle(IntPtr handle);

    static void Check(bool ok) { if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error()); }

    static uint Active(IntPtr job) {
        Accounting data;
        Check(QueryInformationJobObject(job, 1, out data, Marshal.SizeOf(typeof(Accounting)), IntPtr.Zero));
        return data.active;
    }

    static void Drain(IntPtr job) {
        if (Active(job) == 0) return;
        Check(TerminateJobObject(job, 1));
        while (Active(job) != 0) Thread.Sleep(25);
    }

    public static bool Inspect(string name, bool drain) {
        IntPtr job = OpenJobObject(drain ? 12u : 4u, false, name); // QUERY | TERMINATE
        if (job == IntPtr.Zero && Marshal.GetLastWin32Error() == 2) return false;
        Check(job != IntPtr.Zero);
        try {
            if (drain) Drain(job);
            return Active(job) != 0;
        } finally { CloseHandle(job); }
    }

    public static int Run(string name, string file, string args) {
        IntPtr job = CreateJobObject(IntPtr.Zero, name);
        Check(job != IntPtr.Zero);
        if (Marshal.GetLastWin32Error() == 183) throw new InvalidOperationException("Job already exists");
        // JOBOBJECT_EXTENDED_LIMIT_INFORMATION: LimitFlags ở offset 16 trên x86/x64.
        int bytes = IntPtr.Size == 8 ? 144 : 112;
        IntPtr limits = Marshal.AllocHGlobal(bytes);
        Marshal.Copy(new byte[bytes], 0, limits, bytes);
        Marshal.WriteInt32(limits, 16, 0x2000); // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        Check(SetInformationJobObject(job, 9, limits, bytes));
        Marshal.FreeHGlobal(limits);

        Startup start = new Startup();
        start.cb = Marshal.SizeOf(typeof(Startup));
        start.flags = 0x100; // STARTF_USESTDHANDLES
        start.stdin = GetStdHandle(-10); start.stdout = GetStdHandle(-11); start.stderr = GetStdHandle(-12);
        foreach (IntPtr handle in new IntPtr[] { start.stdin, start.stdout, start.stderr })
            Check(SetHandleInformation(handle, 1, 1)); // HANDLE_FLAG_INHERIT
        IntPtr size = IntPtr.Zero;
        InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref size);
        start.attributes = Marshal.AllocHGlobal(size);
        Check(InitializeProcThreadAttributeList(start.attributes, 1, 0, ref size));
        IntPtr listEntry = Marshal.AllocHGlobal(IntPtr.Size);
        Marshal.WriteIntPtr(listEntry, job);
        // PROC_THREAD_ATTRIBUTE_JOB_LIST: không có khoảng hở giữa tạo và gán Job.
        Check(UpdateProcThreadAttribute(start.attributes, 0, (IntPtr)0x2000d, listEntry, (IntPtr)IntPtr.Size, IntPtr.Zero, IntPtr.Zero));
        ProcessInfo child;
        Check(CreateProcess(file, new StringBuilder(args), IntPtr.Zero, IntPtr.Zero, true, 0x08080000, IntPtr.Zero, null, ref start, out child));
        DeleteProcThreadAttributeList(start.attributes);
        Marshal.FreeHGlobal(start.attributes);
        Marshal.FreeHGlobal(listEntry);
        CloseHandle(child.thread);
        Check(WaitForSingleObject(child.process, uint.MaxValue) == 0);
        int code;
        Check(GetExitCodeProcess(child.process, out code));
        CloseHandle(child.process);
        Drain(job);
        CloseHandle(job);
        return code;
    }
}
`;

const runFile = promisify(execFile);

function shellArgs(expression) {
  const script = "$ErrorActionPreference='Stop'\nAdd-Type -TypeDefinition @'\n" + native + "\n'@\n" + expression;
  return ['-NoLogo', '-NoProfile', '-NonInteractive', '-OutputFormat', 'Text', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
}

function powershell() {
  return path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

export function spawnWindowsJob(job, command, options) {
  const args = command.options.windowsVerbatimArguments ? command.args : command.args.map(windowsArg);
  const line = [windowsArg(command.file), ...args].join(' ');
  // Chỉ truyền dữ liệu qua env, không chèn đường dẫn hay argv vào mã PowerShell.
  const env = { ...options.env, HQ_JOB_NAME: job, HQ_JOB_FILE: command.file, HQ_JOB_ARGS: line };
  const invoke = '$name=$env:HQ_JOB_NAME; $file=$env:HQ_JOB_FILE; $line=$env:HQ_JOB_ARGS\n' +
    'Remove-Item Env:HQ_JOB_NAME,Env:HQ_JOB_FILE,Env:HQ_JOB_ARGS\nexit ([HqJob]::Run($name,$file,$line))';
  return spawn(powershell(), shellArgs(invoke), { ...options, env, windowsHide: true });
}

export async function inspectWindowsJob(name, drain = false) {
  const invoke = 'if ([HqJob]::Inspect($env:HQ_JOB_NAME,' + (drain ? '$true' : '$false') + ')) { Write-Output 1 } else { Write-Output 0 }';
  const { stdout } = await runFile(powershell(), shellArgs(invoke), {
    windowsHide: true, timeout: 30000, env: { ...process.env, HQ_JOB_NAME: name },
  });
  if (!/^[01]$/.test(stdout.trim())) throw new Error('Chưa xác định được trạng thái Windows Job');
  return stdout.trim() === '1';
}

export function windowsJobLifecycle(child, name, onError, inspect = inspectWindowsJob) {
  let draining;
  async function waitForEmpty() {
    if (!child.pid) return; // Lỗi spawn trước khi Windows tạo supervisor.
    let interval = 1000;
    for (;;) {
      try { if (!await inspect(name, true)) return; }
      catch (err) { onError(err); }
      await delay(interval);
      interval = Math.min(interval * 2, 30000);
    }
  }
  return {
    // Dừng supervisor trước: sau exit nó không thể tạo thêm Job hoặc CLI.
    // Đóng handle Job sẽ dừng cả cây, kể cả khi PID của CLI đã được tái sử dụng.
    stop() {
      if (child.pid && child.exitCode === null && child.signalCode === null) child.kill();
    },
    drain() { return draining ||= waitForEmpty(); },
  };
}
