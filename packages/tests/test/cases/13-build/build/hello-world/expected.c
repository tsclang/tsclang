#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_str("hello world\n");
    return 0;
}
