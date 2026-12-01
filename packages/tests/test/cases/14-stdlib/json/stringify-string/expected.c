#include "runtime.h"

int main(void) {
    TSC_INIT();
    const String s = tsc_json_stringify_string(STR_LIT("hello"));
    tsc_out_string(s);
    tsc_out_ch('\n');
    tsc_string_release(s);
    return 0;
}
