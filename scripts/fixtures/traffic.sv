// A traffic light: press button 0 to skip the red light.
module traffic #(parameter int CLK_HZ = 12_000_000) (
  input  logic       clk,
  input  logic [3:0] btn,
  output logic [7:0] led,
  output logic [31:0] display_value
);
  typedef enum logic [1:0] {RED, GREEN, YELLOW} state_t;
  state_t state = RED, next;
  logic [31:0] timer = '0;
  localparam int SECOND = CLK_HZ;

  always_ff @(posedge clk) begin
    state <= next;
    timer <= (state != next) ? '0 : timer + 1;
  end

  always_comb begin
    next = state;
    case (state)
      RED:    if (btn[0] || timer == 2 * SECOND - 1) next = GREEN;
      GREEN:  if (timer == 2 * SECOND - 1) next = YELLOW;
      YELLOW: if (timer == SECOND / 2 - 1) next = RED;
      default: next = RED;
    endcase
  end

  assign led = {5'b0, state == GREEN, state == YELLOW, state == RED};
  assign display_value = timer;
endmodule
