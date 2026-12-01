#include "runtime.h"

typedef enum { Dir_north, Dir_south } Dir;
static const char *Dir_values[] = { "north", "south" };

int main(void) {
    TSC_INIT();
    Dir d = Dir_north;
    d = Dir_south;
    tsc_out_str(Dir_values[(int)d]);
    tsc_out_ch('\n');
    return 0;
}
