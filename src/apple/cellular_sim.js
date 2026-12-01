// These identifiers belong to the local test network and have no carrier credentials.
export const TEST_OPERATOR = "v86";
export const TEST_PLMN = "00101";
export const TEST_IMSI = TEST_PLMN + "0000000001";
export const TEST_ICCID = "8900101000000000019";
export const TEST_IMEI = "000000000000018";

function encode_bcd(digits)
{
    const bytes = new Uint8Array(Math.ceil(digits.length / 2));
    for(let i = 0; i < bytes.length; i++)
    {
        const low = Number(digits[2 * i]);
        const high = i * 2 + 1 < digits.length ? Number(digits[2 * i + 1]) : 15;
        bytes[i] = high << 4 | low;
    }
    return bytes;
}

const imsi = encode_bcd("9" + TEST_IMSI); // Odd number of IMSI digits, identity type IMSI.
const spn = new Uint8Array(17).fill(255);
spn[0] = 0;
spn.set(new TextEncoder().encode(TEST_OPERATOR), 1);
export const TEST_SIM_FILES = new Map([
    [0x2FE2, encode_bcd(TEST_ICCID)],
    [0x6F07, Uint8Array.of(imsi.length, ...imsi)],
    [0x6F38, new Uint8Array(8)], // Service table with optional services disabled.
    [0x6F46, spn],
    [0x6FAD, Uint8Array.of(0, 0, 0, 2)], // Administrative data with a two-digit MNC.
]);
