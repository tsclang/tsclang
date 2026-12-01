#include "runtime.h"

int main(void) {
    TSC_INIT();
    const String name = STR_LIT("World");
    String msg = tsc_string_concat(STR_LIT("hello "), name);
    tsc_out_string(msg);
    tsc_out_ch('\n');
    tsc_string_release(msg);
    tsc_string_release(name);
    return 0;
}
