#include "runtime.h"

typedef struct { int _dummy; } Empty;

int main(void) {
    TSC_INIT();
    Empty e = {0};
    tsc_out_str("Empty {}");
    tsc_out_ch('\n');
    return 0;
}
