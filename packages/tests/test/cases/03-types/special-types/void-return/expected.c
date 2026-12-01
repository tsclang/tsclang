#include "runtime.h"

void greet_string(String name) {
    tsc_out_string(name);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    greet_string(STR_LIT("hi"));
    return 0;
}
