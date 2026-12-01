#include "runtime.h"

typedef enum { Dir_north, Dir_south, Dir_east, Dir_west } Dir;
static const char *Dir_values[] = { "north", "south", "east", "west" };

int main(void) {
    TSC_INIT();
    const Dir d = Dir_north;
    tsc_out_str(Dir_values[(int)d]);
    tsc_out_ch('\n');
    return 0;
}
