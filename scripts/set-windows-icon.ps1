param([Parameter(Mandatory=$true)][string]$Executable, [Parameter(Mandatory=$true)][string]$Icon)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
public static class ToolboxIconResource {
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern IntPtr BeginUpdateResource(string file, bool deleteExisting);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool UpdateResource(IntPtr handle, IntPtr type, IntPtr name, ushort language, byte[] data, uint size);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool EndUpdateResource(IntPtr handle, bool discard);
    public static void SetIcon(string executable, string iconPath) {
        byte[] icon = File.ReadAllBytes(iconPath);
        if (icon.Length < 6 || BitConverter.ToUInt16(icon, 0) != 0 || BitConverter.ToUInt16(icon, 2) != 1)
            throw new InvalidDataException("Invalid Windows icon header.");
        int count = BitConverter.ToUInt16(icon, 4);
        int directoryEnd = 6 + 16 * count;
        if (count == 0 || directoryEnd > icon.Length) throw new InvalidDataException("Invalid Windows icon directory.");
        byte[] group = new byte[6 + 14 * count];
        Buffer.BlockCopy(icon, 0, group, 0, 6);
        // The Windows Electron template ships icon group 1 in en-US.
        const ushort language = 0x0409;
        IntPtr handle = BeginUpdateResource(executable, false);
        if (handle == IntPtr.Zero) throw new Win32Exception();
        bool written = false;
        try {
            for (int i = 0; i < count; i++) {
                int entry = 6 + 16 * i;
                int size = checked((int)BitConverter.ToUInt32(icon, entry + 8));
                int offset = checked((int)BitConverter.ToUInt32(icon, entry + 12));
                if (size <= 0 || offset < directoryEnd || offset > icon.Length - size)
                    throw new InvalidDataException("Invalid icon frame.");
                byte[] frame = new byte[size];
                Buffer.BlockCopy(icon, offset, frame, 0, size);
                ushort id = checked((ushort)(i + 1));
                int groupEntry = 6 + 14 * i;
                Buffer.BlockCopy(icon, entry, group, groupEntry, 12);
                Buffer.BlockCopy(BitConverter.GetBytes(id), 0, group, groupEntry + 12, 2);
                if (!UpdateResource(handle, (IntPtr)3, (IntPtr)id, language, frame, (uint)frame.Length))
                    throw new Win32Exception();
            }
            if (!UpdateResource(handle, (IntPtr)14, (IntPtr)1, language, group, (uint)group.Length))
                throw new Win32Exception();
            written = true;
        } finally {
            if (!EndUpdateResource(handle, !written)) throw new Win32Exception();
        }
    }
}
"@
[ToolboxIconResource]::SetIcon((Resolve-Path -LiteralPath $Executable).Path, (Resolve-Path -LiteralPath $Icon).Path)