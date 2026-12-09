#include "runtime.h"

int main(void) {
    TSC_INIT();
    Array_u8 bytes = tsc_encode_utf8(STR_LIT("hi"));
    tsc_out_u64((uint64_t)bytes.length);
    tsc_out_ch('\n');
    tsc_array_free_u8(&bytes);
    return 0;
}
