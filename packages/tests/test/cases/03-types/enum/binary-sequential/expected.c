#include "runtime.h"

typedef enum { Seq_X = 0b00, Seq_Y = 0b01, Seq_Z = 0b10 } Seq;
static const Seq Seq_values[] = { Seq_X, Seq_Y, Seq_Z };
static const char *Seq_names[] = { "X", "Y", "Z" };

int main(void) {
    TSC_INIT();
    tsc_out_str(Seq_names[(int)Seq_Y]);
    tsc_out_ch('\n');
    tsc_out_str(Seq_names[(int)Seq_Z]);
    tsc_out_ch('\n');
    return 0;
}
