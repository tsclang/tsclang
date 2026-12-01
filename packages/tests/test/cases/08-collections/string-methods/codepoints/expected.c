#include "runtime.h"

int main(void) {
    TSC_INIT();
    const String s = STR_LIT("ABC");
    TscCodePointIter _cp_iter_0 = tsc_codepoints(s);
    uint32_t _cp_0 = 0;
    while (tsc_codepoints_next(&_cp_iter_0, &_cp_0)) {
        const uint32_t cp = _cp_0;
        tsc_out_u32(cp);
        tsc_out_ch('\n');
    }
    tsc_string_release(s);
    return 0;
}
