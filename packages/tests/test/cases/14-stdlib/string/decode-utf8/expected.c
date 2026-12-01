#include "runtime.h"

int main(void) {
    TSC_INIT();
    uint8_t _lit_0[] = {104, 105};
    Array_u8 bytes = {.data = _lit_0, .length = 2, .capacity = 2};
    String s = tsc_decode_utf8(bytes);
    tsc_out_string(s);
    tsc_out_ch('\n');
    tsc_string_release(s);
    return 0;
}
