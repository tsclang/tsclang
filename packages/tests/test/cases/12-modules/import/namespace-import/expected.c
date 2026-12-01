#include "runtime.h"

String lib_greet_string(String name) {
    return tsc_string_concat(STR_LIT("hello "), name);
}

static const int32_t lib_VERSION = 1;

int main(void) {
    TSC_INIT();
    tsc_out_string(lib_greet_string(STR_LIT("world")));
    tsc_out_ch('\n');
    tsc_out_i32(lib_VERSION);
    tsc_out_ch('\n');
    return 0;
}
