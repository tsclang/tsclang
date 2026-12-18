#include "runtime.h"

void _tsc_main(void) {
    tsc_out_str("entry\n");
}

void start(void) {
    _tsc_main();
}

int main(void) {
    TSC_INIT();
    start();
    _tsc_main();
    return 0;
}
