#include "runtime.h"

int32_t identity_i32(int32_t x) {
    return x;
}

String identity_string(String x) {
    tsc_string_retain(x);
    return x;
}

int main(void) {
    TSC_INIT();
    tsc_out_i32(identity_i32(42));
    tsc_out_ch('\n');
    tsc_out_string(identity_string(STR_LIT("hi")));
    tsc_out_ch('\n');
    return 0;
}
