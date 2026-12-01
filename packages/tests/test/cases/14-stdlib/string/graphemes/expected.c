#include "runtime.h"

int main(void) {
    TSC_INIT();
    const String s = STR_LIT("hi");
    int32_t count = 0;
    TscGraphemeIter _g_iter_0 = tsc_graphemes(s);
    String _g_0 = {0};
    while (tsc_graphemes_next(&_g_iter_0, &_g_0)) {
        const String g = _g_0;
        count = (int32_t)((uint32_t)count + (uint32_t)1);
    }
    tsc_out_i32(count);
    tsc_out_ch('\n');
    tsc_string_release(s);
    return 0;
}
