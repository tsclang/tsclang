#include "runtime_wasm.h"

int main(void) {
    TSC_INIT();
    const String s = STR_LIT("wasm log");
    tsc_out_string(s);
    tsc_out_ch('\n');
    tsc_string_release(s);
    return 0;
}
