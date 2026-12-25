#include "runtime.h"

int main(void) {
    TSC_INIT();
    String suffix = STR_LIT("-tail");
    int32_t ok = 0;
    for (int32_t i = 0; i < 40; i++) {
        String t = tsc_string_concat(STR_LIT("chunk"), suffix);
        if (t.length == 10) ok++;
        tsc_string_release(t);
    }
    tsc_out_str("ok= ");
    tsc_out_i32((int32_t)(ok));
    tsc_out_ch('\n');
    tsc_out_string(tsc_string_concat(STR_LIT("final"), suffix));
    tsc_out_ch('\n');
    tsc_string_release(suffix);
    return 0;
}
