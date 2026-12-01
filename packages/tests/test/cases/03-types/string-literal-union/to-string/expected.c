#include "runtime.h"

typedef enum { Dir_north, Dir_south } Dir;
static const char *Dir_values[] = { "north", "south" };

int main(void) {
    TSC_INIT();
    const Dir d = Dir_north;
    tsc_out_str(STR_LIT_RUNTIME(Dir_values[(int)d]).data);
    tsc_out_ch('\n');
    return 0;
}
