#!/usr/bin/env bash
# SignForge GS-24 probe (production engine roadmap, Milestone 6).
#
# Read-only: it lists what Linux reports about USB devices and printers.
# It sends NOTHING to the cutter and changes no settings.
# Run it on the Raspberry Pi with the GS-24 plugged in and switched on:
#   bash engine/tools/pi-probe.sh
# then send the file it writes.

set -u
out="gs24-probe-$(date +%Y%m%d-%H%M%S).txt"

section() { printf '\n===== %s =====\n' "$1"; }
run() {
  printf '$ %s\n' "$*"
  if command -v "$1" >/dev/null 2>&1; then "$@" 2>&1 || true; else echo "($1 not installed)"; fi
}

{
  echo "SignForge GS-24 probe, $(date -Is)"
  section "System"
  run uname -a
  [ -r /etc/os-release ] && grep -E '^(PRETTY_NAME|VERSION_ID)=' /etc/os-release
  [ -r /proc/device-tree/model ] && { tr -d '\0' < /proc/device-tree/model; echo; }

  section "USB devices"
  run lsusb
  section "USB tree (drivers)"
  run lsusb -t

  section "Roland devices in detail (vendor 0b75 expected)"
  if command -v lsusb >/dev/null 2>&1 && lsusb -d 0b75: >/dev/null 2>&1; then
    lsusb -v -d 0b75: 2>&1 | grep -E 'idVendor|idProduct|iManufacturer|iProduct|iSerial|bInterfaceClass|bInterfaceSubClass|bInterfaceProtocol|bEndpointAddress|Transfer Type|wMaxPacketSize' || true
  else
    echo "No device with vendor 0b75 found. Is the cutter on and plugged in? The full lsusb list above still helps."
  fi

  section "Device files"
  ls -l /dev/usb/ 2>&1 || true
  ls -l /dev/ttyUSB* /dev/ttyACM* 2>&1 || true

  section "udev details for printer-style devices"
  for dev in /dev/usb/lp*; do
    [ -e "$dev" ] || continue
    echo "--- $dev"
    run udevadm info --query=property --name="$dev"
  done

  section "Kernel messages about USB and printers (last 40)"
  { dmesg 2>/dev/null || sudo -n dmesg 2>/dev/null || echo "(dmesg needs sudo; run: sudo dmesg | grep -iE 'usb|usblp|roland' | tail -40)"; } | grep -iE 'usb|usblp|roland|lp[0-9]|needs sudo' | tail -40

  section "Loaded printer driver"
  lsmod 2>/dev/null | grep -E '^usblp' || echo "usblp not loaded"

  section "CUPS"
  run lpstat -v
  systemctl is-active cups 2>&1 || true

  section "Current user and groups (for permissions)"
  id
} > "$out"

echo "Wrote $out"
echo "Nothing was sent to the cutter. Send this file to Claude."
