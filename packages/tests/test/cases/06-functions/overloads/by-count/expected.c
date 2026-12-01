#include "runtime.h"

void log_string(String msg) {
    tsc_out_string(msg);
    tsc_out_ch('\n');
}

void log_string_i32(String msg, int32_t level) {
    tsc_out_string(msg);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    log_string(STR_LIT("hello"));
    log_string_i32(STR_LIT("world"), 1);
    return 0;
}
