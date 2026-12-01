#include "runtime.h"

void greet_inner_string(String name) {
    tsc_out_string(name);
    tsc_out_ch('\n');
}

static void greet_string(String name) {
    tsc_out_str("before\n");
    greet_inner_string(name);
    tsc_out_str("after\n");
}

int main(void) {
    TSC_INIT();
    greet_string(STR_LIT("Alice"));
    return 0;
}
